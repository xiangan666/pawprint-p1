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
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/** UI-owned request identities. Native configuration and network work never run on the UI thread. */
final class AiBridge {
    interface Events { void send(String type, Object... fields); }
    private static final String UNREADABLE = "AI 配置暂不可读，请解锁设备后在供应商管理中重试。画布与打印不受影响。";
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

    private final java.util.function.Consumer<String> log;
    AiBridge(Activity activity, Events events, java.util.function.Consumer<String> log) { this.activity = activity; this.events = events; this.log=log; }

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
        if (edit && active != null) { status(id, null, "请等待 AI 任务完成再编辑配置");return; }
        log.accept("[AI] #"+id+(edit?" CONFIG_EDIT":" CONFIG_READ"));
        if (edit && editing == id) return;
        boolean busy = edit && editing != 0;
        if (edit && !busy) editing = id;
        int page = generation;
        settings.execute(() -> {
            try {
                AiProfiles saved = edit && !busy ? AiStore.openSettings(activity) : AiStore.load(activity);
                main.post(() -> loaded(page, id, edit, busy, saved, ""));
            } catch (IOException | GeneralSecurityException | RuntimeException failure) {
                log.accept("[AI] ERROR VAULT #"+id+" "+MaintenanceLog.fault(failure));
                main.post(() -> loaded(page, id, edit, busy, null, UNREADABLE));
            }
        });
    }

    void select(long id, String profile) {
        if (id == 0) return;
        if (editing != 0 || active != null || !foreground) {
            status(id, null, "请在前台完成当前操作后再切换供应商");
            return;
        }
        editing = id;
        int page = generation;
        settings.execute(() -> {
            try {
                AiProfiles actual = AiStore.load(activity);
                AiProfiles selected = actual.select(profile);
                AiStore.save(activity, selected);
                log.accept("[AI] SELECT #"+id+" count="+selected.entries.size());
                main.post(() -> changed(page, id, selected, ""));
            } catch (IOException | GeneralSecurityException | RuntimeException failure) {
                reload(page, id, "供应商切换失败，请核对配置后重试");
            }
        });
    }

    private void loaded(int page, long id, boolean edit, boolean busy, AiProfiles saved, String error) {
        if (generation != page) return;
        if (!edit || busy) {
            status(id, saved, busy ? "请先完成当前中转站设置" : error);
            return;
        }
        if (foreground && !activity.isFinishing()) {
            try {
                AiEditor current = new AiEditor(activity, saved, error, main, discovery, closer);
                current.diagnostic=fact->log.accept("[AI] #"+id+" "+fact);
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

    private void status(long id, AiProfiles profiles, String error) {
        AiRelay.Config saved = profiles == null ? null : profiles.current();
        JSONArray choices = new JSONArray();
        if (profiles != null) for (AiProfiles.Entry row : profiles.entries) {
            Map<String, String> entry = new LinkedHashMap<>();
            entry.put("id", row.id);
            entry.put("name", row.name);
            entry.put("model", row.config.model);
            entry.put("protocol", row.config.protocol.name());
            entry.put("host", java.net.URI.create(row.config.endpoint).getHost());
            choices.put(new JSONObject(entry));
        }
        List<Object> fields = new ArrayList<>(Arrays.asList("request", id, "configured", saved != null,
                "profile", profiles == null ? "" : profiles.activeId, "profiles", choices,
                "hasSearchKey", profiles != null && !profiles.searchKey.isEmpty(),
                "endpoint", saved == null ? "" : saved.endpoint, "model", saved == null ? "" : saved.model,
                "protocol", saved == null ? "" : saved.protocol.name(),
                "effort", saved == null ? "" : saved.effort, "budget", saved == null ? 0 : saved.budget,
                "context", saved == null ? 0 : saved.context, "output", saved == null ? 0 : saved.output,
                "error", error));
        if (saved != null && saved.hints.reasoning != null) {
            fields.add("reasoningSupported");
            fields.add(saved.hints.reasoning);
        }
        if (saved != null && saved.hints.vision != null) {
            fields.add("vision");
            fields.add(saved.hints.vision);
        }
        events.send("aiConfig", fields.toArray());
    }

    private void closeEditor() {
        AiEditor old = editor;
        editor = null;
        if (old != null) old.close();
    }

    private void persist(long id, AiProfiles next) {
        closeEditor();
        if (active != null) stop(active, "配置已变更，本次请求已取消");
        int page = generation;
        settings.execute(() -> {
            try {
                AiStore.save(activity, next);
                log.accept("[AI] SAVE #"+id+" count="+next.entries.size());
                main.post(() -> changed(page, id, next, ""));
            } catch (IOException | GeneralSecurityException | RuntimeException failure) {
                reload(page, id, "未能安全保存配置，请检查设备密钥库和存储空间");
            }
        });
    }

    private void reload(int page, long id, String error) {
        try {
            AiProfiles actual = AiStore.load(activity);
            main.post(() -> changed(page, id, actual, error));
        } catch (IOException | GeneralSecurityException | RuntimeException unavailable) {
            main.post(() -> changed(page, id, null, error));
        }
    }

    private void changed(int page, long id, AiProfiles saved, String error) {
        if (page != generation) return;
        editing = 0;
        status(id, saved, error);
    }

    private final class Call {
        final long id;
        final AiRelay relay = new AiRelay();
        final Runnable timeout = () -> { if (active == this) stop(this, AiRelay.TIMEOUT); };
        private final Runnable flush = this::flush;
        private final StringBuilder text = new StringBuilder(), reasoning = new StringBuilder();
        private boolean scheduled, ended;
        Future<?> worker;
        final long start=System.nanoTime();
        boolean first=true;
        long ms() { return (System.nanoTime()-start)/1000000; }
        Call(long id) { this.id = id; relay.diagnostic=fact->log.accept("[AI] #"+id+" "+fact); }

        // Queue at most one UI update, even if the server sends a frame per character.
        synchronized void delta(String content, String thought) {
            if (ended) return;
            if (first) { first=false;log.accept("[AI] #"+id+" FIRST_DELTA "+ms()+"ms"); }
            text.append(content);
            reasoning.append(thought);
            if (!scheduled) scheduled = main.postDelayed(flush, 40);
        }

        private void flush() {
            if (active != this) return;
            String content, thought;
            synchronized (this) {
                scheduled = false;
                if (text.length() == 0 && reasoning.length() == 0) return;
                content = text.toString();
                thought = reasoning.toString();
                text.setLength(0);
                reasoning.setLength(0);
            }
            events.send("aiDelta", "request", id, "content", content, "reasoning", thought);
        }

        void end(boolean success) {
            synchronized (this) { ended = true; }
            main.removeCallbacks(flush);
            main.removeCallbacks(timeout);
            if (success) flush();
        }
    }

    void ask(long id, JSONObject message) {
        if (id == 0 || (active != null && active.id == id)) return;
        if (message == null) { reply(id, null, AiRelay.TOO_LARGE); return; }
        if (!foreground) { reply(id, null, "请回到应用后发送"); return; }
        if (editing != 0) { reply(id, null, "请先完成中转站设置"); return; }
        if (active != null) { reply(id, null, "请先等待或取消上次 AI 请求"); return; }
        Call call = new Call(id);
        active = call;
        main.postDelayed(call.timeout, AiRelay.TIMEOUT_MS);
        call.worker = network.submit(() -> {
            try {
                AiProfiles profiles = AiStore.load(activity);
                if (!profiles.activeId.equals(message.optString("profile", ""))) throw new AiRelay.Failure("供应商已变更，请核对后重新发送");
                AiRelay.Config saved = profiles.current();
                String search = message.has("search") ? string(message, "search") : "";
                String scope=message.optString("scope", "");
                if (!scope.matches("general|studio|compact")) throw new AiRelay.Failure(BAD_INPUT);
                log.accept("[AI] #"+id+" ASK "+scope
                        +" web="+(search.matches("gpt|search|deepseek")?search:"off"));
                if (!search.isEmpty() && !"general".equals(message.optString("scope")))
                    throw new AiRelay.Failure("请在普通对话中使用联网搜索");
                AiResponse.Result answer = call.relay.ask(saved, string(message, "endpoint"), string(message, "model"),
                        string(message, "system"), string(message, "text"), images(message), history(message),
                        flag(message, "stream"), flag(message, "summary"), call::delta,
                        search, message.optString("query", ""), profiles.searchKey);
                finish(call, answer, "");
            } catch (AiRelay.Failure expected) { log.accept("[AI] #"+id+" ERROR REQUEST "+MaintenanceLog.fault(expected));finish(call, null, expected.getMessage()); }
            catch (IOException | GeneralSecurityException | RuntimeException unavailable) { log.accept("[AI] #"+id+" ERROR PREPARE "+MaintenanceLog.fault(unavailable));finish(call, null, UNREADABLE); }
            catch (OutOfMemoryError exhausted) { finish(call, null, "内存不足，请减少图片或文字"); }
        });
    }

    private static String string(JSONObject message, String name) throws AiRelay.Failure {
        Object value = message == null ? null : message.opt(name);
        if (!(value instanceof String)) throw new AiRelay.Failure(BAD_INPUT);
        return (String) value;
    }

    private static boolean flag(JSONObject message, String name) throws AiRelay.Failure {
        if (!message.has(name)) return false;
        Object value = message.opt(name);
        if (!(value instanceof Boolean)) throw new AiRelay.Failure(BAD_INPUT);
        return (Boolean) value;
    }

    private static AiRelay.Turn[] history(JSONObject message) throws AiRelay.Failure {
        if (!message.has("history")) return new AiRelay.Turn[0];
        JSONArray array = message.optJSONArray("history");
        if (array == null || array.length() > AiRelay.MAX_HISTORY) throw new AiRelay.Failure(BAD_INPUT);
        AiRelay.Turn[] result = new AiRelay.Turn[array.length()];
        for (int i = 0; i < result.length; i++) {
            JSONObject turn = array.optJSONObject(i);
            result[i] = new AiRelay.Turn(string(turn, "role"), string(turn, "text"));
        }
        return result;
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

    private void finish(Call call, AiResponse.Result result, String error) {
        main.post(() -> {
            if (call != active) return;
            call.end(result != null);
            log.accept("[AI] #"+call.id+" END "+call.ms()+"ms"+(result==null?" ERROR":" in="+result.inputTokens+" out="+result.outputTokens+" sources="+result.sources.size()+" "+result.searchStatus));
            active = null;
            reply(call.id, result, error);
        });
    }

    private void reply(long id, AiResponse.Result result, String error) {
        JSONArray links = new JSONArray();
        if (result != null) for (Map<String, Object> source : result.sources) links.put(new JSONObject(source));
        events.send("aiReply", "request", id, "content", result == null ? "" : result.content,
                "sources", links, "searchStatus", result == null ? "" : result.searchStatus,
                "reasoning", result == null ? "" : result.reasoning,
                "inputTokens", result == null ? null : result.inputTokens,
                "outputTokens", result == null ? null : result.outputTokens, "error", error);
    }

    void cancel(long id) {
        if (active != null && active.id == id) stop(active, "已取消 AI 请求");
    }

    private void stop(Call call, String error) {
        log.accept("[AI] #"+call.id+(AiRelay.TIMEOUT.equals(error)?" ERROR TIMEOUT ":" CANCEL ")+call.ms()+"ms");
        active = null;
        call.end(false);
        call.relay.cancel(closer);
        call.worker.cancel(true);
        if (error != null) reply(call.id, null, error);
    }
}
