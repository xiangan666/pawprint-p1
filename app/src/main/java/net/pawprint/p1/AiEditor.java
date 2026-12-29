package net.pawprint.p1;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.res.ColorStateList;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.StateListDrawable;
import android.os.Handler;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.CheckedTextView;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;

/** One native-only settings session. Neither the discovery response nor credentials go to JS. */
final class AiEditor {
    interface Save { void accept(AiRelay.Config next); }
    private interface Choice { void select(int index); }

    private static final int GREEN = 0xff205f55, INK = 0xff332e2b, PAPER = 0xfffff8f2, MINT = 0xffe6f3ed;
    private static final int MUTED = 0xff675f59, LINE = 0xffd9e3dd, WHITE = 0xffffffff, WARN = 0xff9b352a;
    private final AiRelay.Config saved;
    private final AiModel.Drafts drafts;
    private final Handler main;
    private final ExecutorService discovery;
    private final Executor closer;
    private final AlertDialog dialog;
    private final LinearLayout box;
    private final TextView routes, result, limits, thinking, details, problem, issue;
    private final EditText address, key, model, context, output, budget;
    private final Button protocols, efforts, fetch, choose, automatic, presets;
    private final boolean canClear;
    private AiRelay.Protocol protocol;
    private String endpoint = "";
    private boolean closed, updating;
    private Map<String, AiModel> models = Collections.emptyMap();
    private AiModel.Draft draft;
    private Listing listing;
    private AlertDialog picker;

    AiEditor(Activity activity, AiRelay.Config saved, String error, Handler main, ExecutorService discovery, Executor closer) {
        this.saved = saved;
        drafts = new AiModel.Drafts(saved);
        this.main = main;
        this.discovery = discovery;
        this.closer = closer;
        canClear = saved != null || !error.isEmpty();
        protocol = saved == null ? AiRelay.Protocol.CHAT : saved.protocol;
        AlertDialog.Builder builder = new AlertDialog.Builder(activity);
        ScrollView scroll = new ScrollView(builder.getContext());
        scroll.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        scroll.setSaveEnabled(false);
        scroll.setBackgroundColor(PAPER);
        box = new LinearLayout(builder.getContext());
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(12), dp(4), dp(12), dp(10));
        scroll.addView(box);

        LinearLayout connection = group("连接与协议");
        protocols = button(connection, protocol.label + "  ▾", false);
        protocols.setOnClickListener(v -> pickProtocol());
        String initial = AiRelay.DEFAULT_ADDRESS;
        if (saved != null) {
            String base = AiRelay.base(saved.endpoint, protocol);
            initial = base.endsWith("/v1") ? base : saved.endpoint;
        }
        address = field(connection, label(connection, "中转站地址 · HTTPS"), AiRelay.DEFAULT_ADDRESS, initial,
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        routes = note(connection, "");
        routes.setTextDirection(View.TEXT_DIRECTION_LTR);
        key = field(connection, label(connection, "API Key"), "输入密钥", "",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        note(connection, "密钥仅在本机加密保存。拉取模型和发送时会交给该站，请先核对地址。");

        LinearLayout modelGroup = group("模型与思考");
        fetch = button(modelGroup, "拉取云端模型", true);
        result = note(modelGroup, "");
        result.setVisibility(View.GONE);
        result.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        choose = button(modelGroup, "选择云端模型", false);
        choose.setVisibility(View.GONE);
        model = field(modelGroup, label(modelGroup, "模型 ID"), "手动输入或从云端选择",
                saved == null ? "" : saved.model, InputType.TYPE_CLASS_TEXT);
        thinking = label(modelGroup, "思考强度");
        efforts = button(modelGroup, "", false);
        efforts.setOnClickListener(v -> pickEffort());
        budget = field(modelGroup, thinking, "留空为自动，不发送思考参数", "", InputType.TYPE_CLASS_NUMBER);
        presets = button(modelGroup, "选择快捷预算  ▾", false);
        presets.setOnClickListener(v -> pickBudget());
        details = note(modelGroup, "");
        automatic = button(modelGroup, "改为自动 · 不发送思考参数", false);
        automatic.setOnClickListener(v -> {
            draft.automatic();
            render();
        });

        LinearLayout tokens = group("上下文与输出");
        context = field(tokens, label(tokens, "上下文上限 · token"), "", "", InputType.TYPE_CLASS_NUMBER);
        output = field(tokens, label(tokens, "最大输出 · token"), "", "", InputType.TYPE_CLASS_NUMBER);
        limits = note(tokens, "");
        note(tokens, "本地核算时，估算输入 + 最大输出 ≤ 上下文上限。");
        issue = note(box, "");
        issue.setTextColor(WARN);
        issue.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        problem = note(box, error);
        problem.setTextColor(WARN);
        problem.setVisibility(error.isEmpty() ? View.GONE : View.VISIBLE);
        problem.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_ASSERTIVE);
        builder.setCustomTitle(title("AI 中转站")).setView(scroll).setPositiveButton("保存", null).setNegativeButton("取消", null);
        if (canClear) builder.setNeutralButton("清除配置", null);
        dialog = secure(builder);
        dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        preview();
        applyModel();
        watch(address, this::routeChanged);
        watch(key, this::credentialsChanged);
        watch(model, this::applyModel);
        watch(context, () -> { if (!updating) { draft.context(value(context)); feedback(); } });
        watch(output, () -> { if (!updating) { draft.output(value(output)); feedback(); } });
        watch(budget, () -> { if (!updating) { draft.budget(value(budget)); feedback(); } });
        fetch.setOnClickListener(v -> {
            if (listing != null) cancel("已取消拉取");
            else start();
        });
        choose.setOnClickListener(v -> pickModel());
    }

    void show(Save save, Runnable dismissed) {
        dialog.setOnDismissListener(ignored -> {
            dispose();
            dismissed.run();
        });
        dialog.show();
        Button positive = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
        positive.setBackground(press(GREEN));
        positive.setTextColor(WHITE);
        positive.setMinHeight(dp(44));
        dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setTextColor(GREEN);
        positive.setOnClickListener(v -> {
            if (closed) return;
            try {
                draft.validate();
                save.accept(new AiRelay.Config(value(address), protocol, value(model), value(key), saved, draft.hints,
                        draft.contextTokens(), draft.outputTokens(), draft.effort, draft.budgetTokens()));
            } catch (AiRelay.Failure invalid) {
                problem.setText(invalid.getMessage());
                problem.setVisibility(View.VISIBLE);
                problem.post(() -> problem.requestRectangleOnScreen(new Rect(0, 0, problem.getWidth(), problem.getHeight())));
            }
        });
        if (canClear) {
            Button clear = dialog.getButton(AlertDialog.BUTTON_NEUTRAL);
            clear.setTextColor(WARN);
            clear.setOnClickListener(v -> { if (!closed) save.accept(null); });
        }
    }

    void close() {
        dispose();
        dialog.dismiss();
    }

    private void dispose() {
        if (closed) return;
        cancel("");
        closed = true;
        if (picker != null) picker.dismiss();
        key.getText().clear();
    }

    private void preview() {
        endpoint = "";
        try {
            endpoint = AiRelay.endpoint(value(address), protocol);
            routes.setText("POST " + endpoint + "\nGET " + AiRelay.base(endpoint, protocol) + "/models");
        } catch (AiRelay.Failure invalid) { routes.setText(invalid.getMessage()); }
        boolean same = saved != null && saved.protocol == protocol && saved.endpoint.equals(endpoint);
        key.setHint(same ? "留空沿用本地址密钥" : saved == null ? "输入密钥" : "地址或协议已变更，请重新输入");
    }

    private void routeChanged() {
        preview();
        if (key.length() > 0) key.getText().clear(); // also invalidates any discovery in flight
        else credentialsChanged();
        applyModel();
    }

    private void credentialsChanged() {
        if (closed) return;
        cancel("");
        result("");
        models = Collections.emptyMap();
        choose.setVisibility(View.GONE);
    }

    private void applyModel() {
        String name = value(model);
        draft = drafts.select(endpoint, protocol, name, models.get(name));
        render();
    }

    private void render() {
        updating = true;
        context.setText(draft.context);
        output.setText(draft.output);
        budget.setText(draft.budget);
        updating = false;
        AiModel hints = draft.hints;
        limits.setText(draft.source + "。上下文" + origin(hints.contextLimit, hints.context())
                + "，输出" + origin(hints.outputLimit, hints.output()) + "。可手调。");
        boolean messages = protocol == AiRelay.Protocol.MESSAGES;
        boolean disabled = Boolean.FALSE.equals(hints.reasoning);
        String capability = disabled ? "云端标为不支持" : hints.reasoning == null ? "云端未说明是否支持" : "云端标为支持";
        efforts.setVisibility(messages ? View.GONE : View.VISIBLE);
        budget.setVisibility(messages ? View.VISIBLE : View.GONE);
        presets.setVisibility(messages && !disabled ? View.VISIBLE : View.GONE);
        thinking.setText(messages ? "思考预算 · token" : "思考强度");
        thinking.setLabelFor(messages ? budget.getId() : efforts.getId());
        if (messages) {
            budget.setEnabled(!disabled);
            details.setText(disabled ? capability + "，请使用自动。" : capability + "。"
                    + (hints.defaultBudget == 0 ? "" : "云端默认 " + hints.defaultBudget + "。")
                    + "Messages 使用 budget_tokens，可用本地快捷预算或手填，至少 1024 且小于最大输出。"
                    + "思考预算包含在最大输出内，不另加。留空为自动，不发送 thinking 字段。");
        } else {
            efforts.setText(level(draft.effort) + (draft.invalidEffort() ? " · 已失效" : "")
                    + (hints.options().isEmpty() ? "" : "  ▾"));
            efforts.setEnabled(!hints.options().isEmpty());
            String origin = !hints.effortLevelsKnown ? "未返回档位，以下为本地手选。"
                    : hints.efforts.isEmpty() ? "未返回可用的云端档位，只能用自动。" : "仅可选择云端提供的档位。";
            details.setText(disabled ? capability + "，请使用自动。" : capability + "。" + origin
                    + (hints.defaultEffort.isEmpty() ? "" : "云端默认为" + level(hints.defaultEffort) + "。")
                    + "自动不发送思考参数。");
        }
        feedback();
    }

    private void feedback() {
        if (draft == null || updating) return;
        boolean messages = protocol == AiRelay.Protocol.MESSAGES;
        boolean overridden = messages ? !draft.budget.isEmpty() : !draft.effort.isEmpty();
        automatic.setVisibility(overridden ? View.VISIBLE : View.GONE);
        presets.setEnabled(draft.budgetPreset(0) > 0);
        String warning = draft.issue();
        issue.setText(warning);
        issue.setVisibility(warning.isEmpty() ? View.GONE : View.VISIBLE);
    }

    private static String origin(int limit, int value) {
        if (limit == 0) return "本地默认 " + value;
        return "云端上限 " + limit + (value == limit ? "" : "（本地预填 " + value + "）");
    }

    private static String level(String value) {
        switch (value) {
            case "none": return "关闭 · none";
            case "minimal": return "极低 · minimal";
            case "low": return "低 · low";
            case "medium": return "中 · medium";
            case "high": return "高 · high";
            case "xhigh": return "超高 · xhigh";
            case "max": return "最高 · max";
            default: return "自动 · 不发送";
        }
    }

    private void pickProtocol() {
        AiRelay.Protocol[] protocolsList = AiRelay.Protocol.values();
        String[] labels = new String[protocolsList.length];
        for (int i = 0; i < labels.length; i++) labels[i] = protocolsList[i].label;
        pick("选择请求协议", labels, protocol.ordinal(), index -> {
            if (protocol == protocolsList[index]) return;
            protocol = protocolsList[index];
            protocols.setText(protocol.label + "  ▾");
            routeChanged();
        });
    }

    private void pickModel() {
        if (models.isEmpty()) return;
        List<String> names = new ArrayList<>(models.keySet());
        pick("选择云端模型", names.toArray(new String[0]), names.indexOf(value(model)), index -> {
            String name = names.get(index);
            if (models.containsKey(name)) model.setText(name);
        });
    }

    private void pickEffort() {
        List<String> values = new ArrayList<>();
        values.add("");
        values.addAll(draft.hints.options());
        String[] labels = new String[values.size()];
        for (int i = 0; i < values.size(); i++) labels[i] = level(values.get(i));
        pick(draft.hints.effortLevelsKnown ? "思考强度 · 云端档位" : "思考强度 · 本地手选", labels,
                values.indexOf(draft.effort), index -> {
                    draft.effort(values.get(index));
                    render();
                });
    }

    private void pickBudget() {
        List<String> values = new ArrayList<>(), labels = new ArrayList<>();
        values.add("");
        labels.add("自动 · 不发送");
        String[] levels = {"低", "中", "高"};
        for (int i = 0; i < levels.length; i++) {
            int amount = draft.budgetPreset(i);
            String value = String.valueOf(amount);
            if (amount == 0 || values.contains(value)) continue;
            values.add(value);
            labels.add(levels[i] + " · " + value + " token");
        }
        pick("本地快捷预算", labels.toArray(new String[0]), values.indexOf(draft.budget), index -> {
            draft.budget(values.get(index));
            render();
        });
    }

    private void pick(String name, String[] labels, int current, Choice choice) {
        if (closed || picker != null) return;
        ArrayAdapter<String> adapter = new ArrayAdapter<String>(box.getContext(), android.R.layout.select_dialog_singlechoice, labels) {
            @Override public View getView(int position, View reuse, ViewGroup parent) {
                CheckedTextView row = (CheckedTextView) super.getView(position, reuse, parent);
                row.setTextColor(INK);
                row.setTextSize(15);
                row.setCheckMarkTintList(ColorStateList.valueOf(GREEN));
                row.setSingleLine(false);
                row.setMinHeight(dp(52));
                row.setPadding(dp(18), dp(10), dp(18), dp(10));
                return row;
            }
        };
        picker = secure(new AlertDialog.Builder(box.getContext()).setCustomTitle(title(name)).setNegativeButton("取消", null)
                .setSingleChoiceItems(adapter, current, (d, which) -> {
                    if (!closed && picker == d) choice.select(which);
                    d.dismiss();
                }));
        picker.setOnDismissListener(d -> { if (picker == d) picker = null; });
        picker.show();
        picker.getButton(AlertDialog.BUTTON_NEGATIVE).setTextColor(GREEN);
    }

    private AlertDialog secure(AlertDialog.Builder builder) {
        AlertDialog next = builder.create();
        next.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        next.getWindow().getDecorView().setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        next.getWindow().getDecorView().setSaveEnabled(false);
        return next;
    }

    private final class Listing {
        final AiRelay relay = new AiRelay();
        final Runnable timeout = () -> { if (listing == this) cancel("模型拉取超时，可重试或手动输入"); };
        Future<?> worker;
    }

    private void start() {
        if (closed) return;
        AiRelay.Access access;
        try { access = new AiRelay.Access(value(address), protocol, value(key), saved); }
        catch (AiRelay.Failure invalid) { result(invalid.getMessage()); return; }
        Listing current = new Listing();
        listing = current;
        fetch.setText("取消拉取");
        result("正在拉取模型…");
        choose.setEnabled(false);
        main.postDelayed(current.timeout, 30_000);
        current.worker = discovery.submit(() -> {
            try {
                Map<String, AiModel> found = current.relay.models(access);
                main.post(() -> finish(current, found, ""));
            } catch (AiRelay.Failure failure) {
                main.post(() -> finish(current, null, failure.getMessage()));
            } catch (RuntimeException | OutOfMemoryError failure) {
                main.post(() -> finish(current, null, "读取模型列表失败，可手动填写模型 ID"));
            }
        });
    }

    private void finish(Listing current, Map<String, AiModel> found, String error) {
        if (listing != current || closed) return;
        listing = null;
        main.removeCallbacks(current.timeout);
        fetch.setText("拉取云端模型");
        choose.setEnabled(true);
        result(error);
        if (found == null) return;
        models = found;
        choose.setVisibility(View.VISIBLE);
        choose.setText("选择云端模型（" + models.size() + "）  ▾");
        if (models.containsKey(value(model))) {
            applyModel();
            result(draft.issue().isEmpty() ? "已刷新当前模型，保留已保存和手调值。" : "已刷新。原设置超出新范围，请调整后再保存。");
        } else result("列表已更新，未更改模型。");
    }

    private void result(String text) {
        result.setText(text);
        result.setVisibility(text.isEmpty() ? View.GONE : View.VISIBLE);
    }

    private void cancel(String reason) {
        Listing current = listing;
        if (current == null) return;
        finish(current, null, reason);
        current.relay.cancel(closer);
        if (current.worker != null) current.worker.cancel(true);
    }

    private int dp(int size) { return Math.round(box.getResources().getDisplayMetrics().density * size); }

    private GradientDrawable rounded(int fill, int border, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(fill);
        shape.setCornerRadius(dp(radius));
        if (border != 0) shape.setStroke(dp(1), border);
        return shape;
    }

    private RippleDrawable press(int fill) {
        return new RippleDrawable(ColorStateList.valueOf(0x33205f55), rounded(fill, 0, 12), null);
    }

    private void add(LinearLayout parent, View child, int top) {
        LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT);
        layout.topMargin = dp(top);
        parent.addView(child, layout);
    }

    private TextView title(String text) {
        TextView title = new TextView(box.getContext());
        title.setText(text);
        title.setTextColor(GREEN);
        title.setTextSize(20);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setPadding(dp(20), dp(16), dp(20), dp(12));
        return title;
    }

    private LinearLayout group(String name) {
        LinearLayout card = new LinearLayout(box.getContext());
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(12), dp(12), dp(12), dp(12));
        card.setBackground(rounded(WHITE, LINE, 16));
        TextView heading = title(name);
        heading.setTextSize(16);
        heading.setPadding(0, 0, 0, 0);
        add(card, heading, 0);
        add(box, card, 10);
        return card;
    }

    private TextView label(LinearLayout parent, String title) {
        TextView label = new TextView(box.getContext());
        label.setText(title);
        label.setTextColor(INK);
        label.setTextSize(14);
        label.setTypeface(Typeface.DEFAULT_BOLD);
        add(parent, label, 12);
        return label;
    }

    private TextView note(LinearLayout parent, String content) {
        TextView text = new TextView(box.getContext());
        text.setText(content);
        text.setTextColor(MUTED);
        text.setTextSize(13);
        text.setLineSpacing(dp(2), 1);
        add(parent, text, 6);
        return text;
    }

    private Button button(LinearLayout parent, String text, boolean primary) {
        Button button = new Button(box.getContext());
        button.setId(View.generateViewId());
        button.setSaveEnabled(false);
        button.setAllCaps(false);
        button.setText(text);
        button.setTextSize(14);
        button.setTextColor(new ColorStateList(new int[][]{{-android.R.attr.state_enabled}, {}},
                new int[]{MUTED, primary ? WHITE : GREEN}));
        button.setBackgroundTintList(null);
        button.setBackground(press(primary ? GREEN : MINT));
        button.setStateListAnimator(null);
        button.setGravity(Gravity.CENTER);
        button.setMinHeight(dp(48));
        button.setPadding(dp(10), dp(8), dp(10), dp(8));
        add(parent, button, 6);
        return button;
    }

    private EditText field(LinearLayout parent, TextView label, String hint, String value, int type) {
        EditText input = new EditText(box.getContext());
        input.setId(View.generateViewId());
        input.setSingleLine(true);
        input.setInputType(type == InputType.TYPE_CLASS_NUMBER ? type : type | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        input.setImeOptions(EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        input.setSaveEnabled(false);
        input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        input.setTextSize(15);
        input.setTextColor(INK);
        input.setHintTextColor(MUTED);
        input.setHint(hint);
        input.setText(value);
        StateListDrawable states = new StateListDrawable();
        states.addState(new int[]{-android.R.attr.state_enabled}, rounded(PAPER, LINE, 12));
        states.addState(new int[]{android.R.attr.state_focused}, rounded(WHITE, GREEN, 12));
        states.addState(new int[0], rounded(WHITE, LINE, 12));
        input.setBackgroundTintList(null);
        input.setBackground(states);
        input.setMinHeight(dp(48));
        input.setPadding(dp(12), dp(8), dp(12), dp(8));
        label.setLabelFor(input.getId());
        add(parent, input, 5);
        return input;
    }

    private static void watch(EditText field, Runnable changed) {
        field.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) { }
            @Override public void afterTextChanged(Editable s) { changed.run(); }
        });
    }

    private static String value(EditText field) { return field.getText().toString().trim(); }
}
