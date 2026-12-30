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
    interface Save { void accept(AiProfiles next); }
    private interface Choice { void select(int index); }

    private static final int GREEN = 0xff126957, INK = 0xff183a36, PAPER = 0xfff7f9f6, MINT = 0xffe2f2ea;
    private static final int MUTED = 0xff526966, LINE = 0xffdfe8e2, WHITE = 0xffffffff, WARN = 0xff9b352a;
    private final AiProfiles original;
    private AiProfiles profiles;
    private AiRelay.Config saved;
    private AiModel.Drafts drafts;
    private final Handler main;
    private final ExecutorService discovery;
    private final Executor closer;
    private final AlertDialog dialog;
    private final LinearLayout box;
    private final TextView routes, result, limits, thinking, details, problem, issue, available;
    private final List<Button> contextSteps = new ArrayList<>(), outputSteps = new ArrayList<>();
    private final EditText name, address, key, model, context, output, budget;
    private final Button selector, create, remove, search, protocols, efforts, fetch, choose, automatic, presets;
    private final boolean unreadable;
    private AiRelay.Protocol protocol;
    private String editingId = "", endpoint = "";
    private boolean closed, updating, loading, dirty;
    private Map<String, AiModel> models = Collections.emptyMap();
    private AiModel.Draft draft;
    private Listing listing;
    private AlertDialog picker;

    AiEditor(Activity activity, AiProfiles initial, String error, Handler main, ExecutorService discovery, Executor closer) {
        unreadable = initial == null || !error.isEmpty();
        profiles = original = unreadable ? AiProfiles.empty() : initial;
        this.main = main;
        this.discovery = discovery;
        this.closer = closer;
        AlertDialog.Builder builder = new AlertDialog.Builder(activity);
        ScrollView scroll = new ScrollView(builder.getContext());
        scroll.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        scroll.setSaveEnabled(false);
        scroll.setBackgroundColor(PAPER);
        box = new LinearLayout(builder.getContext());
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(12), dp(4), dp(12), dp(10));
        scroll.addView(box);

        LinearLayout manager = group("供应商配置");
        selector = button(manager, "", false);
        selector.setOnClickListener(v -> pickProfile());
        LinearLayout row = new LinearLayout(box.getContext());
        row.setOrientation(LinearLayout.HORIZONTAL);
        add(manager, row, 6);
        create = button(row, "＋ 新增", false);
        create.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        create.setOnClickListener(v -> switchTo(null));
        remove = button(row, "删除此配置", false);
        LinearLayout.LayoutParams cell = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        cell.setMarginStart(dp(6));
        remove.setLayoutParams(cell);
        remove.setTextColor(WARN);
        remove.setOnClickListener(v -> removeProfile());
        search = button(manager, "", false);
        search.setOnClickListener(v -> editSearch());
        note(manager, "保存后启用所选配置。取消会放弃本次更改，包括删除和搜索设置。");
        problem = note(box, "");
        problem.setTextColor(WARN);
        problem.setVisibility(View.GONE);
        problem.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_ASSERTIVE);
        LinearLayout connection = group("连接与协议");
        name = field(connection, label(connection, "配置名称 · 可改名"), "给这份连接起个名字", "", InputType.TYPE_CLASS_TEXT);
        protocols = button(connection, "", false);
        protocols.setOnClickListener(v -> pickProtocol());
        address = field(connection, label(connection, "服务地址 · HTTPS"), "", "",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        routes = note(connection, "");
        routes.setTextDirection(View.TEXT_DIRECTION_LTR);
        key = field(connection, label(connection, "API Key"), "", "",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        note(connection, "密钥仅在本机加密保存。拉取模型和发送时会交给该站，请先核对地址。");

        LinearLayout modelGroup = group("模型与思考");
        fetch = button(modelGroup, "拉取云端模型", true);
        result = note(modelGroup, "");
        result.setVisibility(View.GONE);
        result.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        choose = button(modelGroup, "选择云端模型", false);
        choose.setVisibility(View.GONE);
        model = field(modelGroup, label(modelGroup, "模型 ID"), "手动输入或从云端选择", "", InputType.TYPE_CLASS_TEXT);
        thinking = label(modelGroup, "思考强度");
        efforts = button(modelGroup, "", false);
        efforts.setOnClickListener(v -> pickEffort());
        budget = field(modelGroup, thinking, "留空为自动，不发送思考参数", "", InputType.TYPE_CLASS_NUMBER);
        presets = button(modelGroup, "选择快捷预算  ▾", false);
        presets.setOnClickListener(v -> pickBudget());
        details = note(modelGroup, "");
        note(modelGroup, "强度控制模型的推理投入，不保证返回思考内容。Responses 摘要和流式显示在对话偏好中设置。");
        automatic = button(modelGroup, "改为自动 · 不发送思考参数", false);
        automatic.setOnClickListener(v -> {
            dirty = true;
            draft.automatic();
            render();
        });

        LinearLayout tokens = group("Token 上限");
        context = tokenField(tokens, "上下文长度", false);
        output = tokenField(tokens, "最大输出", true);
        available = note(tokens, "");
        available.setTextColor(GREEN);
        available.setTypeface(Typeface.DEFAULT_BOLD);
        limits = note(tokens, "");
        note(tokens, "1K = 1,000，1M = 1,000,000。点输入框可精确填写。灰色档位超出已知上限或与当前参数冲突。模型未声明上限时，请核对服务商说明。\n可在对话的「＋」中压缩上下文。");
        issue = note(box, "");
        issue.setTextColor(WARN);
        issue.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        builder.setCustomTitle(title("模型与连接")).setView(scroll).setNegativeButton("取消", null);
        if (unreadable) {
            box.removeAllViews();
            note(box, "无法读取原有配置。可取消并稍后重试；清除后需要重新填写所有连接和搜索密钥。").setTextColor(WARN);
        } else builder.setPositiveButton("保存", null);
        if (unreadable || !profiles.isEmpty()) builder.setNeutralButton("全部清除", null);
        dialog = secure(builder);
        dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        if (unreadable) return;
        open(profiles.active());
        watch(name, () -> problem.setVisibility(View.GONE));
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
        dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setTextColor(GREEN);
        Button clear = dialog.getButton(AlertDialog.BUTTON_NEUTRAL);
        if (clear != null) {
            clear.setTextColor(WARN);
            clear.setOnClickListener(v -> confirm("清除全部配置？", unreadable
                    ? "确认后将立即移除所有供应商和搜索密钥，无法恢复。"
                    : "将删除所有供应商和搜索密钥，放弃当前编辑。点保存后生效。", "全部清除", () -> {
                if (unreadable) save.accept(AiProfiles.empty());
                else { profiles = AiProfiles.empty(); open(null); }
            }));
        }
        if (unreadable) return;
        Button positive = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
        positive.setBackground(press(GREEN));
        positive.setTextColor(WHITE);
        positive.setMinHeight(dp(44));
        positive.setOnClickListener(v -> {
            if (closed) return;
            try { save.accept(snapshot()); }
            catch (AiRelay.Failure invalid) { problem(invalid); }
        });
    }

    private void problem(AiRelay.Failure invalid) {
        problem.setText(invalid.getMessage());
        problem.setVisibility(View.VISIBLE);
        problem.post(() -> problem.requestRectangleOnScreen(new Rect(0, 0, problem.getWidth(), problem.getHeight())));
    }

    private AiProfiles snapshot() throws AiRelay.Failure {
        // Search and deletion can be saved even when no model has been set up yet.
        if (!dirty && saved == null && profiles != original) return profiles;
        if (!dirty && saved != null) return profiles.select(editingId);
        draft.validate();
        AiRelay.Config config = new AiRelay.Config(value(address), protocol, value(model), modelKey(), saved, draft.hints,
                draft.contextTokens(), draft.outputTokens(), draft.effort, draft.budgetTokens());
        original.checkPublic(value(name), config.endpoint, config.model);
        return profiles.put(editingId, value(name), config);
    }

    private String modelKey() throws AiRelay.Failure {
        String input = key.getText().toString();
        if (!input.equals(input.trim())) throw new AiRelay.Failure("API Key 不能包含空格或换行");
        return input;
    }

    private void open(AiProfiles.Entry entry) {
        credentialsChanged();
        editingId = entry == null ? "" : entry.id;
        saved = entry == null ? null : entry.config;
        drafts = new AiModel.Drafts(saved);
        protocol = saved == null ? AiRelay.Protocol.CHAT : saved.protocol;
        String initial = "";
        if (saved != null) {
            String base = AiRelay.base(saved.endpoint, protocol);
            initial = base.endsWith("/v1") ? base : saved.endpoint;
        }
        loading = true;
        name.setText(entry == null ? "" : entry.name);
        protocols.setText(protocol.label + "  ▾");
        address.setText(initial);
        key.setText("");
        model.setText(saved == null ? "" : saved.model);
        loading = dirty = false;
        boolean has = !profiles.entries.isEmpty();
        selector.setVisibility(has ? View.VISIBLE : View.GONE);
        selector.setText((entry == null ? "选择已有配置" : "切换 · " + entry.name) + "  ▾");
        create.setVisibility(entry == null ? View.GONE : View.VISIBLE);
        create.setEnabled(profiles.entries.size() < AiProfiles.MAX_ENTRIES);
        remove.setVisibility(entry == null ? View.GONE : View.VISIBLE);
        searchLabel();
        problem.setVisibility(View.GONE);
        preview();
        applyModel();
    }

    private void pickProfile() {
        String[] labels = new String[profiles.entries.size()];
        int current = -1;
        for (int i = 0; i < labels.length; i++) {
            AiProfiles.Entry entry = profiles.entries.get(i);
            labels[i] = entry.name + "\n" + entry.config.model + " · " + entry.config.protocol.label;
            if (entry.id.equals(editingId)) current = i;
        }
        pick("选择供应商配置", labels, current, i -> switchTo(profiles.entries.get(i)));
    }

    private void switchTo(AiProfiles.Entry entry) {
        if (closed || (entry != null && entry.id.equals(editingId))) return;
        if (dirty) confirm("放弃当前编辑？", "切换或新增会丢弃这份连接未保存的修改。", "放弃修改", () -> open(entry));
        else open(entry);
    }

    private void removeProfile() {
        if (saved == null) return;
        confirm("删除此配置？", "将移除所选供应商、模型和密钥，不影响其他配置和独立搜索密钥。点保存后生效。", "删除", () -> {
            try {
                profiles = profiles.remove(editingId);
                open(profiles.active());
            } catch (AiRelay.Failure invalid) { problem(invalid); }
        });
    }

    private void confirm(String title, String message, String label, Runnable accepted) {
        if (closed || picker != null) return;
        picker = secure(new AlertDialog.Builder(box.getContext()).setCustomTitle(title(title)).setMessage(message)
                .setNegativeButton("取消", null).setPositiveButton(label, (d, which) -> {
                    if (!closed && picker == d) accepted.run();
                }));
        picker.setOnDismissListener(d -> { if (picker == d) picker = null; });
        picker.show();
        picker.getButton(AlertDialog.BUTTON_POSITIVE).setTextColor(WARN);
        picker.getButton(AlertDialog.BUTTON_NEGATIVE).setTextColor(GREEN);
    }

    private void searchLabel() {
        search.setText("联网搜索 · " + (profiles.searchKey.isEmpty() ? "未配置（可选）" : "已配置") + "  ›");
    }

    private void editSearch() {
        if (closed || picker != null) return;
        boolean has = !profiles.searchKey.isEmpty();
        ScrollView scroll = new ScrollView(box.getContext());
        LinearLayout form = new LinearLayout(box.getContext());
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(dp(20), 0, dp(20), dp(12));
        form.setBackgroundColor(PAPER);
        scroll.addView(form);
        note(form, "可选的全局搜索密钥，在本机加密保存。不会自动使用模型密钥。仅用于以下固定接口：");
        note(form, AiSearch.API).setTextDirection(View.TEXT_DIRECTION_LTR);
        note(form, "使用独立搜索时，仅向搜索服务发送查询词；搜索结果会交给当前模型。搜索和模型调用可能分别计费。");
        EditText secret = field(form, label(form, "DeepSeek Search API Key"), has ? "已配置，留空保留" : "", "",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        TextView hint = note(form, "返回后，点「保存」才会生效。");
        AlertDialog.Builder builder = new AlertDialog.Builder(box.getContext()).setCustomTitle(title("联网搜索"))
                .setView(scroll).setPositiveButton("完成", null).setNegativeButton("取消", null);
        if (has) builder.setNeutralButton("删除密钥", null);
        AlertDialog edit = picker = secure(builder);
        edit.setOnDismissListener(d -> {
            secret.setText("");
            if (picker == d) picker = null;
        });
        edit.show();
        edit.getButton(AlertDialog.BUTTON_NEGATIVE).setTextColor(GREEN);
        Button done = edit.getButton(AlertDialog.BUTTON_POSITIVE);
        done.setTextColor(GREEN);
        done.setOnClickListener(v -> {
            if (closed || picker != edit) return;
            try {
                if (secret.length() != 0) profiles = profiles.withSearchKey(secret.getText().toString());
                searchLabel();
                edit.dismiss();
            } catch (AiRelay.Failure invalid) {
                hint.setTextColor(WARN);
                hint.setText(invalid.getMessage());
            }
        });
        if (has) {
            Button delete = edit.getButton(AlertDialog.BUTTON_NEUTRAL);
            delete.setTextColor(WARN);
            delete.setOnClickListener(v -> {
                if (closed || picker != edit) return;
                picker = null;
                edit.dismiss();
                confirm("删除搜索密钥？", "不会删除供应商或模型密钥。点保存后生效。", "删除", () -> {
                    try { profiles = profiles.withSearchKey(""); searchLabel(); }
                    catch (AiRelay.Failure invalid) { problem(invalid); }
                });
            });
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
        key.setText("");
    }

    private void preview() {
        endpoint = "";
        if (value(address).isEmpty()) routes.setText("可填写 HTTPS 服务根地址或完整接口地址。");
        else try {
            endpoint = AiRelay.endpoint(value(address), protocol);
            routes.setText("POST " + endpoint + "\nGET " + AiRelay.base(endpoint, protocol) + "/models");
        } catch (AiRelay.Failure invalid) { routes.setText(invalid.getMessage()); }
        boolean same = saved != null && saved.protocol == protocol && saved.endpoint.equals(endpoint);
        key.setHint(same ? "留空沿用本配置密钥" : saved == null ? "" : "地址或协议已变更，请重新输入");
    }

    private void routeChanged() {
        preview();
        if (key.length() > 0) key.setText(""); // also invalidates any discovery in flight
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
        context.setText(context.hasFocus() ? draft.context : AiModel.displayTokens(draft.context));
        output.setText(output.hasFocus() ? draft.output : AiModel.displayTokens(draft.output));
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
        updateSteps(contextSteps, false);
        updateSteps(outputSteps, true);
        String warning = draft.issue();
        try {
            int remaining = draft.contextTokens() - draft.outputTokens();
            available.setText(warning.isEmpty() ? "可用于输入和历史：" + remaining + " token" : "");
        } catch (AiRelay.Failure incomplete) { available.setText(""); }
        available.setVisibility(available.length() == 0 ? View.GONE : View.VISIBLE);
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
            dirty = true;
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
                    dirty = true;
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
            dirty = true;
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
                    if (closed || picker != d) return;
                    picker = null;
                    d.dismiss();
                    choice.select(which);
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

    java.util.function.Consumer<String> diagnostic = fact -> {};
    private final class Listing {
        final AiRelay relay = new AiRelay();
        final Runnable timeout = () -> { if (listing == this) cancel("模型拉取超时，可重试或手动输入"); };
        Future<?> worker;
    }

    private void start() {
        if (closed) return;
        AiRelay.Access access;
        try {
            access = new AiRelay.Access(value(address), protocol, modelKey(), saved);
            original.checkPublic(access.endpoint);
            profiles.checkPublic(access.endpoint);
        }
        catch (AiRelay.Failure invalid) { result(invalid.getMessage()); return; }
        Listing current = new Listing();
        current.relay.diagnostic=diagnostic;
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
            dirty = true;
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

    private void updateSteps(List<Button> buttons, boolean isOutput) {
        String value = isOutput ? draft.output : draft.context;
        for (Button chip : buttons) {
            int n = (Integer) chip.getTag();
            chip.setEnabled(draft.selectable(isOutput, n));
            chip.setSelected(String.valueOf(n).equals(value));
        }
    }

    private EditText tokenField(LinearLayout parent, String caption, boolean isOutput) {
        // Raw numeric keyboard, without a digits-only filter that would strip the
        // display suffix when the view loses focus. The saved value is an integer.
        EditText input = field(parent, label(parent, caption), "输入 token 数量", "", InputType.TYPE_CLASS_TEXT);
        input.setRawInputType(InputType.TYPE_CLASS_NUMBER);
        input.setOnFocusChangeListener((view, focused) -> {
            if (updating || draft == null) return;
            String raw = isOutput ? draft.output : draft.context;
            updating = true;
            input.setText(focused ? raw : AiModel.displayTokens(raw));
            if (focused) input.selectAll();
            updating = false;
        });
        LinearLayout grid = new LinearLayout(box.getContext());
        grid.setOrientation(LinearLayout.VERTICAL);
        add(parent, grid, 2);
        List<Button> buttons = isOutput ? outputSteps : contextSteps;
        for (int n : isOutput ? AiModel.OUTPUT_STEPS : AiModel.CONTEXT_STEPS) {
            Button chip = new Button(box.getContext());
            chip.setTag(n);
            chip.setText(AiModel.displayTokens(String.valueOf(n)));
            chip.setContentDescription(caption + " " + chip.getText() + "，" + n + " token");
            chip.setAllCaps(false);
            chip.setTextSize(13);
            chip.setTypeface(Typeface.DEFAULT_BOLD);
            chip.setPadding(dp(2), dp(4), dp(2), dp(4));
            chip.setMinWidth(0);
            chip.setMinimumWidth(0);
            chip.setMinHeight(dp(42));
            chip.setStateListAnimator(null);
            chip.setBackgroundTintList(null);
            StateListDrawable colors = new StateListDrawable();
            colors.addState(new int[]{-android.R.attr.state_enabled}, rounded(PAPER, LINE, 22));
            colors.addState(new int[]{android.R.attr.state_selected}, rounded(INK, 0, 22));
            colors.addState(new int[0], rounded(MINT, 0, 22));
            chip.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33205f55), colors, null));
            chip.setTextColor(new ColorStateList(new int[][]{{-android.R.attr.state_enabled},
                    {android.R.attr.state_selected}, {}}, new int[]{0xff889795, WHITE, INK}));
            chip.setOnClickListener(v -> {
                if (closed || !draft.selectable(isOutput, n)) return;
                dirty = true;
                if (isOutput) draft.output(String.valueOf(n)); else draft.context(String.valueOf(n));
                updating = true;
                input.setText(input.hasFocus() ? String.valueOf(n) : chip.getText());
                input.setSelection(input.length());
                updating = false;
                feedback();
            });
            buttons.add(chip);
        }
        // Fit the whole row when possible; wrap on narrow dialogs and large text.
        grid.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
            int width = r - l;
            if (width <= 0 || width == or - ol) return;
            int min = Math.max(dp(45), (int) Math.ceil(buttons.get(0).getPaint().measureText("256K")) + dp(12));
            int cols = width >= buttons.size() * min ? buttons.size() : Math.max(1, Math.min(3, width / min));
            if (Integer.valueOf(cols).equals(grid.getTag())) return;
            grid.setTag(cols);
            grid.post(() -> {
                if (closed || !Integer.valueOf(cols).equals(grid.getTag())) return;
                for (Button chip : buttons) if (chip.getParent() != null) ((ViewGroup) chip.getParent()).removeView(chip);
                grid.removeAllViews();
                for (int start = 0; start < buttons.size(); start += cols) {
                    LinearLayout row = new LinearLayout(box.getContext());
                    row.setOrientation(LinearLayout.HORIZONTAL);
                    add(grid, row, 5);
                    for (int i = start; i < Math.min(start + cols, buttons.size()); i++) {
                        LinearLayout.LayoutParams cell = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
                        if (i != start) cell.setMarginStart(dp(4));
                        row.addView(buttons.get(i), cell);
                    }
                }
            });
        });
        return input;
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

    private void watch(EditText field, Runnable changed) {
        field.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) { }
            @Override public void afterTextChanged(Editable s) {
                if (closed || loading || updating) return;
                dirty = true;
                changed.run();
            }
        });
    }

    private static String value(EditText field) { return field.getText().toString().trim(); }
}
