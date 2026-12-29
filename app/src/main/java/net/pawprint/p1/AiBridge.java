package net.pawprint.p1;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.security.GeneralSecurityException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/** UI-owned request identities. Native configuration and network work never run on the UI thread. */
final class AiBridge {
    interface Events { void send(String type, Object... fields); }
    private static final String UNREADABLE = "读取 AI 配置失败，请清除后重新设置";
    private static final String BAD_INPUT = "AI 请求格式无效，请重新发送";
    private final Activity activity;
    private final Events events;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService settings = Executors.newSingleThreadExecutor();
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private final ExecutorService discovery = Executors.newSingleThreadExecutor();
    private final ExecutorService closer = Executors.newSingleThreadExecutor();
    private int generation;
    private long editing;
    private AiEditor editor;
    private Call active;
    boolean foreground;

    AiBridge(Activity activity, Events events) { this.activity = activity; this.events = events; }

    void reset() {
        generation++;
        editing = 0;
        closeEditor();
        if (active != null) stop(active, null);
    }

    void close() {
        reset();
        settings.shutdown();
        network.shutdownNow();
        discovery.shutdownNow();
        closer.shutdown();
    }

    void config(long id, boolean edit) {
        if (id == 0) return;
        if (edit && editing == id) return;
        boolean busy = edit && editing != 0;
        if (edit && !busy) editing = id;
        int page = generation;
        settings.execute(() -> {
            try {
                AiRelay.Config saved = AiStore.load(activity);
                main.post(() -> loaded(page, id, edit, busy, saved, ""));
            } catch (IOException | GeneralSecurityException | RuntimeException failure) {
                main.post(() -> loaded(page, id, edit, busy, null, UNREADABLE));
            }
        });
    }

    private void loaded(int page, long id, boolean edit, boolean busy, AiRelay.Config saved, String error) {
        if (generation != page) return;
        if (!edit || busy) {
            status(id, saved, busy ? "请先完成当前中转站设置" : error);
            return;
        }
        if (foreground && !activity.isFinishing()) {
            try {
                AiEditor current = new AiEditor(activity, saved, error, main, discovery, closer);
                editor = current;
                current.show(next -> {
                    if (editor == current) persist(id, next);
                }, () -> {
                    if (editor != current) return;
                    editor = null;
                    editing = 0;
                    status(id, saved, error);
                });
                return;
            } catch (RuntimeException unavailable) { closeEditor(); }
        }
        editing = 0;
        status(id, saved, "请回到应用后重新打开中转站设置");
    }

    private void status(long id, AiRelay.Config saved, String error) {
        List<Object> fields = new ArrayList<>(Arrays.asList("request", id, "configured", saved != null,
                "endpoint", saved == null ? "" : saved.endpoint, "model", saved == null ? "" : saved.model,
                "protocol", saved == null ? "" : saved.protocol.name(),
                "effort", saved == null ? "" : saved.effort, "budget", saved == null ? 0 : saved.budget,
                "error", error));
        if (saved != null && saved.hints.reasoning != null) {
            fields.add("reasoningSupported");
            fields.add(saved.hints.reasoning);
        }
        events.send("aiConfig", fields.toArray());
    }

    private void closeEditor() {
        AiEditor old = editor;
        editor = null;
        if (old != null) old.close();
    }

    private void persist(long id, AiRelay.Config next) {
        closeEditor();
        if (active != null) stop(active, "配置已变更，本次请求已取消");
        int page = generation;
        settings.execute(() -> {
            try {
                if (next == null) AiStore.clear(activity);
                else AiStore.save(activity, next);
                main.post(() -> changed(page, id, next, ""));
            } catch (IOException | GeneralSecurityException | RuntimeException failure) {
                String error = next == null ? "清除 AI 配置失败，请重试" : "未能安全保存配置，请检查设备密钥库和存储空间";
                try {
                    AiRelay.Config actual = AiStore.load(activity);
                    main.post(() -> changed(page, id, actual, error));
                } catch (IOException | GeneralSecurityException | RuntimeException unavailable) {
                    main.post(() -> changed(page, id, null, error));
                }
            }
        });
    }

    private void changed(int page, long id, AiRelay.Config saved, String error) {
        if (page != generation) return;
        editing = 0;
        status(id, saved, error);
    }

    private final class Call {
        final long id;
        final AiRelay relay = new AiRelay();
        final Runnable timeout = () -> { if (active == this) stop(this, AiRelay.TIMEOUT); };
        Future<?> worker;
        Call(long id) { this.id = id; }
    }

    void ask(long id, JSONObject message) {
        if (id == 0 || (active != null && active.id == id)) return;
        if (message == null) { reply(id, "", AiRelay.TOO_LARGE); return; }
        if (!foreground) { reply(id, "", "请回到应用后发送"); return; }
        if (editing != 0) { reply(id, "", "请先完成中转站设置"); return; }
        if (active != null) { reply(id, "", "请先等待或取消上次 AI 请求"); return; }
        Call call = new Call(id);
        active = call;
        main.postDelayed(call.timeout, AiRelay.TIMEOUT_MS);
        call.worker = network.submit(() -> {
            try {
                AiRelay.Config saved = AiStore.load(activity);
                String answer = call.relay.ask(saved, string(message, "endpoint"), string(message, "model"),
                        string(message, "system"), string(message, "text"), images(message));
                finish(call, answer, "");
            } catch (AiRelay.Failure expected) { finish(call, "", expected.getMessage()); }
            catch (IOException | GeneralSecurityException | RuntimeException unavailable) { finish(call, "", UNREADABLE); }
            catch (OutOfMemoryError exhausted) { finish(call, "", "内存不足，请减少画布数量"); }
        });
    }

    private static String string(JSONObject message, String name) throws AiRelay.Failure {
        Object value = message == null ? null : message.opt(name);
        if (!(value instanceof String)) throw new AiRelay.Failure(BAD_INPUT);
        return (String) value;
    }

    private static AiRelay.Image[] images(JSONObject message) throws AiRelay.Failure {
        if (!message.has("images")) return new AiRelay.Image[0];
        JSONArray array = message.optJSONArray("images");
        if (array == null || array.length() > AiRelay.MAX_IMAGES) throw new AiRelay.Failure(BAD_INPUT);
        AiRelay.Image[] result = new AiRelay.Image[array.length()];
        for (int i = 0; i < result.length; i++) {
            JSONObject image = array.optJSONObject(i);
            result[i] = new AiRelay.Image(string(image, "id"), string(image, "png"));
        }
        return result;
    }

    private void finish(Call call, String content, String error) {
        main.post(() -> {
            if (call != active) return;
            main.removeCallbacks(call.timeout);
            active = null;
            reply(call.id, content, error);
        });
    }

    private void reply(long id, String content, String error) {
        events.send("aiReply", "request", id, "content", content, "error", error);
    }

    void cancel(long id) {
        if (active != null && active.id == id) stop(active, "已取消 AI 请求");
    }

    private void stop(Call call, String error) {
        active = null;
        main.removeCallbacks(call.timeout);
        call.relay.cancel(closer);
        call.worker.cancel(true);
        if (error != null) reply(call.id, "", error);
    }
}
