package net.pawprint.p1;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.cert.Certificate;
import java.util.Arrays;
import java.util.Map;
import javax.net.ssl.HttpsURLConnection;

import static net.pawprint.p1.AiRelay.Protocol.CHAT;
import static net.pawprint.p1.AiRelay.Protocol.MESSAGES;
import static net.pawprint.p1.AiRelay.Protocol.RESPONSES;

/** No network, Android jar, filesystem, or credentials. */
public final class AiRelayTest {
    private static final String BASE = "https://relay.invalid/prefix/v1";
    private static final String URL = BASE + "/chat/completions";
    private static final String KEY = "test-placeholder-only";
    private static final String MODEL = "org/vision-1:trial";
    private static final String PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwC"
            + "AAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    private static final String OK = "{\"usage\":{\"cost\":0.1,\"n\":1},\"choices\":[{\"message\":{\"role\":\"assistant\","
            + "\"reasoning_content\":\"ignore\",\"content\":\"好\\n\\uD83D\\uDC3E\\\"\\\\\\/\"},\"finish_reason\":\"stop\"}],\"extra\":[true,null,false]}";
    private static final String RESPONSE = "{\"status\":\"completed\",\"output\":[{\"type\":\"reasoning\",\"text\":\"ignore\"},"
            + "{\"type\":\"message\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":\"A\"},"
            + "{\"type\":\"output_text\",\"text\":\"B\"}]}]}";
    private static final String MESSAGE = "{\"type\":\"message\",\"role\":\"assistant\",\"stop_reason\":\"end_turn\",\"content\":["
            + "{\"type\":\"thinking\",\"thinking\":\"ignore\"},{\"type\":\"text\",\"text\":\"A\"},{\"type\":\"text\",\"text\":\"B\"}]}";
    private static final AiRelay.Image[] NONE = {};
    private static int checks;

    private static void check(boolean valid) {
        checks++;
        if (!valid) throw new AssertionError("Check " + checks);
    }

    interface Attempt { void run() throws Exception; }
    private static void fails(Attempt attempt, String hint) throws Exception {
        try { attempt.run(); throw new AssertionError("Expected failure: " + hint); }
        catch (AiRelay.Failure e) {
            check(e.getMessage().contains(hint) && !e.getMessage().contains(KEY) && !e.getMessage().contains("private"));
        }
    }

    private static final class Mock extends HttpsURLConnection {
        final ByteArrayOutputStream body = new ByteArrayOutputStream();
        boolean closed, read;
        int status = 200;
        String reply = OK;
        Runnable beforeReply = () -> { };
        Mock() throws IOException { super(new URL(URL)); }
        @Override public void connect() { throw new AssertionError("Unexpected network operation"); }
        @Override public void disconnect() { closed = true; }
        @Override public boolean usingProxy() { return false; }
        @Override public String getCipherSuite() { return null; }
        @Override public Certificate[] getLocalCertificates() { return null; }
        @Override public Certificate[] getServerCertificates() { return null; }
        @Override public OutputStream getOutputStream() { return body; }
        @Override public int getResponseCode() { beforeReply.run(); return status; }
        @Override public InputStream getInputStream() {
            read = true;
            return new ByteArrayInputStream(reply.getBytes(StandardCharsets.UTF_8));
        }
        @Override public InputStream getErrorStream() { throw new AssertionError("Read error body"); }

        void auth(AiRelay.Protocol protocol) {
            if (protocol == MESSAGES) {
                check(KEY.equals(getRequestProperty("x-api-key")) && "2023-06-01".equals(getRequestProperty("anthropic-version")));
                check(getRequestProperty("Authorization") == null);
            } else {
                check(("Bearer " + KEY).equals(getRequestProperty("Authorization")));
                check(getRequestProperty("x-api-key") == null && getRequestProperty("anthropic-version") == null);
            }
        }

        String sent() { return sent(CHAT); }

        String sent(AiRelay.Protocol protocol) {
            check(closed && read && getRequestMethod().equals("POST") && getDoOutput());
            check(!getInstanceFollowRedirects() && !getUseCaches());
            check(getConnectTimeout() > 0 && getReadTimeout() > 0);
            auth(protocol);
            check(getRequestProperty("Content-Type").startsWith("application/json") && fixedContentLength == body.size());
            String json = new String(body.toByteArray(), StandardCharsets.UTF_8);
            check(!json.contains(KEY) && !json.contains(BASE));
            return json;
        }

        AiRelay relay() { return relay(URL); }

        AiRelay relay(String expected) {
            return new AiRelay(address -> {
                check(address.toString().equals(expected));
                return this;
            });
        }
    }

    private static String ask(AiRelay r, AiRelay.Config saved, AiRelay.Image... images) throws Exception {
        return r.ask(saved, URL, MODEL, "规则\n\"A\"", "问\\答\t🐾", images);
    }

    private static String repeated(char code, int count) {
        char[] chars = new char[count];
        Arrays.fill(chars, code);
        return new String(chars);
    }

    private static AiRelay.Config config(AiRelay.Protocol protocol, AiModel hints, int context, int output,
            String effort, int budget) throws Exception {
        return new AiRelay.Config(BASE, protocol, MODEL, KEY, null, hints, context, output, effort, budget);
    }

    private static String send(Mock mock, AiRelay.Config saved, AiRelay.Image... images) throws Exception {
        return mock.relay(saved.endpoint).ask(saved, saved.endpoint, MODEL, "规则", "问题", images);
    }

    private static void protocols() throws Exception {
        for (AiRelay.Protocol protocol : AiRelay.Protocol.values()) {
            check(AiRelay.endpoint(BASE, protocol).equals(BASE + protocol.path));
            String destination = protocol == CHAT ? URL : BASE + (protocol == RESPONSES ? "/responses" : "/messages");
            for (String path : new String[]{"", "/", "/chat/completions", "/responses/", "/messages", "/models"})
                check(AiRelay.endpoint(BASE + path, protocol).equals(destination));
            check(AiRelay.endpoint("https://relay.invalid/custom/messages", protocol).equals(
                    destination.replace("/prefix/v1/", "/custom/")));
            AiRelay.Config auto = config(protocol, AiModel.DEFAULT, 8192, 2048, "", 0);
            check(auto.endpoint.equals(destination));
            check(new AiRelay.Access(BASE, protocol, "", auto).modelsUrl().equals(BASE + "/models"));
            fails(() -> new AiRelay.Access(BASE + "/other", protocol, "", auto), "变更");
            fails(() -> new AiRelay.Access(BASE, protocol == CHAT ? RESPONSES : CHAT, "", auto), "变更");
            String reply = protocol == CHAT ? OK : protocol == RESPONSES ? RESPONSE : MESSAGE;
            String output = protocol == CHAT ? "max_completion_tokens" : protocol == RESPONSES ? "max_output_tokens" : "max_tokens";
            String start = "{\"model\":\"" + MODEL + "\",\"stream\":false,\"" + output + "\":2048,";
            String route = protocol == CHAT ? "\"messages\":[{\"role\":\"system\",\"content\":\"规则\"},"
                    : protocol == RESPONSES ? "\"instructions\":\"规则\",\"input\":[" : "\"system\":\"规则\",\"messages\":[";
            String user = route + "{\"role\":\"user\",\"content\":";
            for (int count : new int[]{0, 1, 2}) {
                Mock mock = new Mock();
                mock.reply = reply;
                AiRelay.Image[] images = new AiRelay.Image[count];
                String type = protocol == RESPONSES ? "input_text" : "text";
                String text = "{\"type\":\"" + type + "\",\"text\":\"";
                String parts = count == 0 ? "\"问题\"" : "[" + text + "问题\"}";
                for (int i = 0; i < count; i++) {
                    images[i] = new AiRelay.Image("id-" + i, PNG);
                    parts += "," + text + "画布 id: id-" + i + "\"},";
                    if (protocol == CHAT) parts += "{\"type\":\"image_url\",\"image_url\":{\"url\":\"" + PNG + "\"}}";
                    else if (protocol == RESPONSES) parts += "{\"type\":\"input_image\",\"image_url\":\"" + PNG + "\"}";
                    else parts += "{\"type\":\"image\",\"source\":{\"type\":\"base64\",\"media_type\":\"image/png\",\"data\":\""
                            + PNG.substring(PNG.indexOf(',') + 1) + "\"}}";
                }
                if (count > 0) parts += "]";
                check(send(mock, auto, images).equals(protocol == CHAT ? "好\n🐾\"\\/" : "AB"));
                check(mock.sent(protocol).equals(start + user + parts + "}]}"));
            }
            AiRelay.Config manual = config(protocol, AiModel.DEFAULT, 8192, 2048,
                    protocol == MESSAGES ? "" : "high", protocol == MESSAGES ? 1024 : 0);
            Mock mock = new Mock();
            mock.reply = reply;
            send(mock, manual);
            String reasoning = protocol == CHAT ? "\"reasoning_effort\":\"high\"," : protocol == RESPONSES
                    ? "\"reasoning\":{\"effort\":\"high\"}," : "\"thinking\":{\"type\":\"enabled\",\"budget_tokens\":1024},";
            check(mock.sent(protocol).equals(start + reasoning + user + "\"问题\"}]}"));
            roundtrip(manual);
            for (String invalid : new String[]{reply.replace("assistant", "user"), reply.replace("A\"", KEY + "\"").replace("好", KEY),
                    protocol == CHAT ? MESSAGE : OK, "{\"error\":{\"message\":\"private\"}}", reply + "x"}) {
                Mock bad = new Mock();
                bad.reply = invalid;
                fails(() -> send(bad, auto), "回复");
            }
        }
        AiRelay.Config responses = config(RESPONSES, AiModel.DEFAULT, 8192, 2048, "", 0);
        AiRelay.Config messages = config(MESSAGES, AiModel.DEFAULT, 8192, 2048, "", 0);
        Mock flat = new Mock();
        flat.reply = "{\"output_text\":\"正文\"}";
        check(send(flat, responses).equals("正文"));
        for (String invalid : new String[]{RESPONSE.replace("completed", "incomplete"), RESPONSE.replace("completed", "failed"),
                RESPONSE.replace("output_text", "reasoning"), RESPONSE.replace("output_text", "refusal"),
                RESPONSE.replace("\"A\"", "42"), "{\"output\":[],\"output_text\":\"private\"}"}) {
            Mock bad = new Mock();
            bad.reply = invalid;
            fails(() -> send(bad, responses), "回复");
        }
        for (String invalid : new String[]{MESSAGE.replace("message", "message_delta"),
                MESSAGE.replace("end_turn", "max_tokens"), MESSAGE.replace("end_turn", "tool_use"),
                MESSAGE.replace("text", "thinking"), MESSAGE.replace("\"B\"", "null"), "{\"content\":\"private\"}"}) {
            Mock bad = new Mock();
            bad.reply = invalid;
            fails(() -> send(bad, messages), "回复");
        }
    }

    private static void roundtrip(AiRelay.Config config) throws Exception {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        config.write(new DataOutputStream(bytes));
        check(config.sameAs(AiRelay.Config.read(new DataInputStream(new ByteArrayInputStream(bytes.toByteArray())))));
        bytes.write(0);
        try {
            AiRelay.Config.read(new DataInputStream(new ByteArrayInputStream(bytes.toByteArray())));
            throw new AssertionError("Trailing config data");
        } catch (IOException expected) { checks++; }
    }

    private static AiRelay.Config reload(AiRelay.Config config) throws Exception {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        config.write(new DataOutputStream(bytes));
        return AiRelay.Config.read(new DataInputStream(new ByteArrayInputStream(bytes.toByteArray())));
    }

    private static AiModel hints(AiRelay.Protocol protocol, String fields) throws Exception {
        Mock mock = new Mock();
        mock.reply = "{\"data\":[{\"id\":\"" + MODEL + "\"," + fields + "}]}";
        return mock.relay(BASE + "/models").models(new AiRelay.Access(BASE, protocol, KEY, null)).get(MODEL);
    }

    private static void effortRanges() throws Exception {
        String advertised = "\"reasoning\":{\"supported\":true,\"levels\":[\"none\",\"HIGH\",{\"effort\":\"xhigh\"},\"high\",\"private\"],"
                + "\"default_effort\":\"low\"}";
        check(AiModel.DEFAULT.options().equals(Arrays.asList("none", "minimal", "low", "medium", "high", "xhigh", "max")));
        check(!AiModel.DEFAULT.effortLevelsKnown && AiModel.DEFAULT.reasoning == null);
        for (AiRelay.Protocol protocol : new AiRelay.Protocol[]{CHAT, RESPONSES}) {
            AiModel subset = hints(protocol, advertised);
            check(subset.effortLevelsKnown && subset.options().equals(Arrays.asList("none", "high", "xhigh")));
            check(subset.defaultEffort.isEmpty());
            fails(() -> config(protocol, subset, 8192, 2048, "low", 0), "思考强度");
            fails(() -> config(protocol, subset, 8192, 2048, "HIGH", 0), "思考强度");
            fails(() -> config(protocol, subset, 8192, 2048, "high\"", 0), "思考强度");
            fails(() -> config(protocol, subset, 8192, 2048, null, 0), "思考强度");
            for (String value : new String[]{"", "none", "high", "xhigh"}) {
                AiRelay.Config saved = reload(config(protocol, subset, 8192, 2048, value, 0));
                check(saved.protocol == protocol && saved.effort.equals(value) && saved.budget == 0 && saved.hints.sameAs(subset));
                Mock request = new Mock();
                request.reply = protocol == CHAT ? OK : RESPONSE;
                send(request, saved);
                String body = request.sent(protocol);
                String field = protocol == CHAT ? "\"reasoning_effort\":\"" + value + "\"" : "\"reasoning\":{\"effort\":\"" + value + "\"}";
                check(value.isEmpty() ? !body.contains("reasoning") : body.contains(field));
                check(!body.contains("thinking") && !body.contains("budget_tokens"));
                check(!body.contains(protocol == CHAT ? "\"reasoning\":" : "\"reasoning_effort\":"));
            }
            for (String levels : new String[]{"[]", "[\"private\",42,null]"}) {
                AiModel empty = hints(protocol, "\"supported_reasoning_efforts\":" + levels + ",\"default_reasoning_effort\":\"high\"");
                check(empty.effortLevelsKnown && empty.options().isEmpty() && empty.defaultEffort.isEmpty());
                AiRelay.Config restored = reload(config(protocol, empty, 8192, 2048, "", 0));
                check(restored.hints.options().isEmpty() && restored.hints.effortLevelsKnown);
                fails(() -> config(protocol, restored.hints, 8192, 2048, "high", 0), "思考强度");
            }
            AiModel denied = hints(protocol, advertised + ",\"metadata\":{\"supports_reasoning\":false}");
            check(Boolean.FALSE.equals(denied.reasoning) && denied.options().isEmpty());
            fails(() -> config(protocol, denied, 8192, 2048, "none", 0), "思考强度");
            roundtrip(config(protocol, denied, 8192, 2048, "", 0));
            AiModel noList = hints(protocol, "\"supported_parameters\":[\"reasoning_effort\"]");
            check(Boolean.TRUE.equals(noList.reasoning) && !noList.effortLevelsKnown && noList.options().equals(AiModel.DEFAULT.options()));
        }
        String split = "\"reasoning\":{\"levels\":[\"low\",\"high\"]},\"thinking\":{\"supported\":false}";
        check(hints(CHAT, split).options().equals(Arrays.asList("low", "high")));
        AiModel denied = hints(MESSAGES, split);
        check(Boolean.FALSE.equals(denied.reasoning));
        fails(() -> config(MESSAGES, denied, 8192, 2048, "", 1024), "思考预算");
        fails(() -> config(MESSAGES, AiModel.DEFAULT, 8192, 2048, "low", 0), "思考强度");
        fails(() -> config(RESPONSES, AiModel.DEFAULT, 8192, 2048, "high", 1024), "思考预算");
        for (int budget : new int[]{0, 1024, 2047}) {
            AiRelay.Config messages = reload(config(MESSAGES, AiModel.DEFAULT, 2100, 2048, "", budget));
            check(messages.protocol == MESSAGES && messages.effort.isEmpty() && messages.budget == budget);
            // Input + maximum output fits. Adding the included budget a second time would reject this request.
            Mock request = new Mock();
            request.reply = MESSAGE;
            send(request, messages);
            String body = request.sent(MESSAGES);
            check(!body.contains("reasoning") && body.contains("\"max_tokens\":2048"));
            check(budget == 0 ? !body.contains("thinking") : body.contains("\"thinking\":{\"type\":\"enabled\",\"budget_tokens\":" + budget + "}"));
        }
        for (int invalid : new int[]{-1, 1, 1023, 2048, 2049})
            fails(() -> config(MESSAGES, AiModel.DEFAULT, 8192, 2048, "", invalid), "思考预算");
    }

    private static void editorDrafts() throws Exception {
        AiModel first = hints(CHAT, "\"context_length\":32768,\"max_output_tokens\":8192,"
                + "\"reasoning\":{\"efforts\":[\"low\",\"high\"],\"default_effort\":\"high\"}");
        AiModel narrow = hints(CHAT, "\"context_length\":16384,\"max_output_tokens\":4096,"
                + "\"supported_reasoning_efforts\":[\"low\"],\"default_reasoning_effort\":\"low\"");
        AiRelay.Config saved = reload(config(CHAT, first, 12000, 3072, "low", 0));
        AiModel.Drafts editor = new AiModel.Drafts(saved);
        AiModel.Draft original = editor.select(URL, CHAT, MODEL, null);
        check(original.contextTokens() == 12000 && original.outputTokens() == 3072 && original.effort.equals("low"));
        check(editor.select(URL, CHAT, MODEL, first) == original && original.effort.equals("low"));
        original.context("15000");
        original.output("4000");
        original.effort("high");
        AiModel.Draft other = editor.select(URL, CHAT, "other", narrow);
        check(other.effort.equals("low") && other.contextTokens() == 16384 && other.outputTokens() == 4096);
        check(editor.select(URL, CHAT, "manual", null).effort.isEmpty());
        check(editor.select(BASE + "/responses", RESPONSES, MODEL, null).effort.isEmpty());
        check(editor.select(AiRelay.endpoint("https://other.invalid", CHAT), CHAT, MODEL, null).effort.isEmpty());
        check(editor.select(URL, CHAT, MODEL, first) == original && original.effort.equals("high"));
        check(original.contextTokens() == 15000 && original.outputTokens() == 4000 && original.issue().isEmpty());
        original.refresh(narrow);
        check(original.effort.equals("high") && original.invalidEffort() && original.issue().contains("思考强度"));
        fails(original::validate, "思考强度");
        original.automatic();
        original.refresh(first);
        check(original.effort.isEmpty() && original.issue().isEmpty());
        original.output("5000");
        original.refresh(narrow);
        check(original.outputTokens() == 5000 && original.issue().contains("最大输出"));
        original.output("");
        original.refresh(first);
        check(original.output.isEmpty() && original.issue().contains("正整数"));
        AiModel.Draft fresh = editor.select(URL, CHAT, "fresh", null);
        fresh.refresh(first);
        check(fresh.contextTokens() == first.context() && fresh.outputTokens() == first.output() && fresh.effort.equals("high"));
        fresh.automatic();
        fresh.refresh(narrow);
        check(fresh.effort.isEmpty() && fresh.outputTokens() == narrow.output());
        AiModel disabled = hints(MESSAGES, "\"supports_thinking\":false");
        AiModel budget = hints(MESSAGES, "\"thinking\":{\"supported\":true,\"default_budget_tokens\":1536}");
        AiModel.Draft messages = editor.select(BASE + "/messages", MESSAGES, MODEL, budget);
        check(messages.budgetTokens() == 1536 && messages.effort.isEmpty());
        messages.budget("1700");
        messages.refresh(budget);
        check(messages.budgetTokens() == 1700 && messages.issue().isEmpty());
        messages.refresh(disabled);
        check(messages.budgetTokens() == 1700 && messages.issue().contains("思考预算") && messages.budgetPreset(0) == 0);
        messages.automatic();
        messages.refresh(budget);
        check(messages.budgetTokens() == 0 && messages.issue().isEmpty());
        for (int output : new int[]{512, 1024, 1025, 2048, 4096, 32000}) {
            messages.output(String.valueOf(output));
            int last = 0;
            for (int level = 0; level < 3; level++) {
                int amount = messages.budgetPreset(level);
                check(output <= 1024 ? amount == 0 : amount >= 1024 && amount < output && amount >= last);
                last = amount;
            }
        }
        check(fresh.budgetPreset(0) == 0);
        AiRelay.Config withBudget = reload(config(MESSAGES, budget, 8192, 4096, "", 2000));
        AiModel.Draft restored = new AiModel.Drafts(withBudget).select(withBudget.endpoint, MESSAGES, MODEL, budget);
        check(restored.contextTokens() == 8192 && restored.outputTokens() == 4096 && restored.budgetTokens() == 2000);
    }

    private static void versionTwo() throws Exception {
        // Exact earlier layout: the metadata record ended with default_budget, before the v3 range-presence byte.
        for (int flag : new int[]{-1, 0, 1}) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            DataOutputStream out = new DataOutputStream(bytes);
            out.writeUTF(BASE + "/responses");
            out.writeUTF(MODEL);
            out.writeUTF(KEY);
            out.writeByte(2);
            out.writeUTF("RESPONSES");
            out.writeInt(8192);
            out.writeInt(4096);
            out.writeByte(flag);
            out.writeByte(flag == 1 ? 1 : 0);
            if (flag == 1) out.writeUTF("low");
            out.writeUTF(flag == 1 ? "low" : "");
            out.writeInt(0);
            out.writeInt(6000);
            out.writeInt(3000);
            out.writeUTF(flag == 1 ? "low" : flag == 0 ? "" : "medium");
            out.writeInt(0);
            AiRelay.Config read = AiRelay.Config.read(new DataInputStream(new ByteArrayInputStream(bytes.toByteArray())));
            check(read.protocol == RESPONSES && read.context == 6000 && read.output == 3000);
            check(flag == 1 ? read.hints.options().equals(Arrays.asList("low")) : flag == 0
                    ? read.hints.options().isEmpty() : read.hints.options().equals(AiModel.DEFAULT.options()));
            roundtrip(read);
        }
    }

    private static void models() throws Exception {
        String url = BASE + "/models";
        String listing = "{\"data\":[{\"id\":\"alpha\",\"context_length\":65536,\"max_output_tokens\":\"8192\","
                + "\"reasoning\":{\"levels\":[\"low\",\"HIGH\",\"high\",\"private\"],\"default\":\"high\",\"budget_tokens\":2048}},"
                + "{\"id\":\"beta\",\"metadata\":{\"context_window\":4096,\"supports_reasoning\":false},"
                + "\"top_provider\":{\"max_completion_tokens\":1024}},\"manual\",{\"id\":\"extra\",\"reasoning\":true},"
                + "{\"id\":\"bad\",\"context_length\":-32,\"max_output_tokens\":1.1,\"reasoning\":\"private\"},"
                + "{\"id\":\"alpha\"},null,42,\"\",\"" + KEY + "\",{\"id\":\"x\\nX\"}]}";
        for (AiRelay.Protocol protocol : AiRelay.Protocol.values()) {
            Mock mock = new Mock();
            mock.reply = listing;
            AiRelay.Access access = new AiRelay.Access(BASE, protocol, KEY, null);
            Map<String, AiModel> result = mock.relay(url).models(access);
            check(mock.closed && mock.read && mock.getRequestMethod().equals("GET") && !mock.getDoOutput() && mock.body.size() == 0);
            check(!mock.getInstanceFollowRedirects() && !mock.getUseCaches() && mock.getConnectTimeout() > 0 && mock.getReadTimeout() > 0);
            mock.auth(protocol);
            check(result.size() == 5 && !result.containsKey(KEY));
            AiModel alpha = result.get("alpha"), beta = result.get("beta");
            check(alpha.context() == 65536 && alpha.output() == 8192 && Boolean.TRUE.equals(alpha.reasoning));
            check(alpha.options().equals(Arrays.asList("low", "high")) && alpha.defaultEffort.equals("high") && alpha.defaultBudget == 2048);
            check(beta.context() == 4096 && beta.output() == 1024 && beta.options().isEmpty());
            check(result.get("extra").options().contains("medium") && result.get("extra").efforts.isEmpty());
            check(result.get("manual").sameAs(AiModel.DEFAULT) && result.get("bad").sameAs(AiModel.DEFAULT));
            roundtrip(config(protocol, alpha, 16384, 4096, protocol == MESSAGES ? "" : "low", protocol == MESSAGES ? 2048 : 0));
            fails(() -> config(protocol, alpha, 65537, 4096, "", 0), "上下文");
            fails(() -> config(protocol, alpha, 65536, 8193, "", 0), "输出");
            fails(() -> config(protocol, alpha, 4096, 4096, "", 0), "小于");
            fails(() -> config(protocol, alpha, 65536, 4096, "medium", 0), "思考强度");
            fails(() -> config(protocol, beta, 4096, 1024, "low", 0), "思考强度");
        }
        AiRelay.Access access = new AiRelay.Access(BASE, CHAT, KEY, null);
        Mock alt = new Mock();
        alt.reply = "{\"models\":[{\"id\":\"short\",\"max_output_tokens\":5,\"reasoning_effort_levels\":[\"minimal\",\"high\"]}]}";
        AiModel shortModel = alt.relay(url).models(access).get("short");
        check(shortModel.options().equals(Arrays.asList("minimal", "high")));
        fails(() -> config(RESPONSES, shortModel, 1024, 5, "", 0), "低于协议");
        for (String invalid : new String[]{"[]", "{", "{}", listing + "x", "{\"data\":{}}", "{\"data\":[]}",
                "{\"data\":[null,{},false,\"" + KEY + "\"]}", "{\"data\":[\"a\"],\"error\":\"private\"}",
                "{\"data\":[\"x\"],\"data\":[]}", repeated('x', 2097153)}) {
            Mock bad = new Mock();
            bad.reply = invalid;
            fails(() -> bad.relay(url).models(access), "模型");
        }
        for (int status : new int[]{302, 401, 404, 429, 500}) {
            Mock bad = new Mock();
            bad.status = status;
            fails(() -> bad.relay(url).models(access), "");
            check(!bad.read && bad.closed);
        }
        Mock cancel = new Mock();
        AiRelay active = cancel.relay(url);
        cancel.beforeReply = () -> active.cancel(Runnable::run);
        fails(() -> active.models(access), "取消");
        check(cancel.closed && !cancel.read);
        fails(() -> config(RESPONSES, AiModel.DEFAULT, 16384, 15, "", 0), "输出");
        fails(() -> config(CHAT, AiModel.DEFAULT, 16384, 2048, "", 1024), "思考预算");
        fails(() -> config(MESSAGES, AiModel.DEFAULT, 16384, 2048, "", 1023), "思考预算");
        fails(() -> config(MESSAGES, AiModel.DEFAULT, 16384, 2048, "", 2048), "思考预算");
        AiRelay.Config tiny = config(CHAT, AiModel.DEFAULT, 512, 300, "", 0);
        AiRelay offline = new AiRelay(address -> { throw new AssertionError("Budget must precede open"); });
        fails(() -> offline.ask(tiny, URL, MODEL, "", repeated('文', 200), NONE), "估算");
        fails(() -> ask(offline, tiny, new AiRelay.Image("canvas", PNG)), "估算");
        ByteArrayOutputStream legacy = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(legacy);
        out.writeUTF(URL);
        out.writeUTF(MODEL);
        out.writeUTF(KEY);
        AiRelay.Config read = AiRelay.Config.read(new DataInputStream(new ByteArrayInputStream(legacy.toByteArray())));
        check(read.sameAs(new AiRelay.Config(BASE, MODEL, KEY, null)));
    }

    public static void main(String[] args) throws Exception {
        check(AiRelay.fits(repeated('A', 3 * 1024 * 1024)));
        check(!AiRelay.fits(repeated('A', 3 * 1024 * 1024 + 1)));
        check(AiRelay.fits(repeated('画', 1024 * 1024)));
        check(!AiRelay.fits(repeated('画', 1024 * 1024 + 1)));
        for (String value : new String[]{" HTTPS://RELAY.invalid/prefix/ ", BASE, BASE + "/", URL, URL + "/"})
            check(AiRelay.endpoint(value).equals(URL));
        check(AiRelay.endpoint("https://relay.invalid").equals("https://relay.invalid/v1/chat/completions"));
        check(AiRelay.endpoint("https://relay.invalid:8443/a/b/chat/completions/").equals("https://relay.invalid:8443/a/b/chat/completions"));
        for (String invalid : new String[]{null, "", "http://relay.invalid", "https:/relay.invalid", BASE + "?token=private",
                BASE + "#frag", "https://user@relay.invalid", "https://user:pass@relay.invalid", "https://relay.invalid:65536/",
                "https://relay.invalid:0", BASE + "/../v1", BASE + "/%2f", BASE + "/\\abc", BASE + "\r\nHeader: value"})
            fails(() -> AiRelay.endpoint(invalid), "HTTPS");

        AiRelay.Config saved = new AiRelay.Config(BASE, MODEL, KEY, null);
        check(new AiRelay.Config(URL, "new-model", "", saved).key.equals(KEY));
        fails(() -> new AiRelay.Config("https://another.invalid", MODEL, "", saved), "变更");
        fails(() -> new AiRelay.Config(BASE + "/new", MODEL, "", saved), "变更");
        fails(() -> new AiRelay.Config(BASE, KEY, "", saved), "API Key");
        fails(() -> new AiRelay.Config(BASE, MODEL, "", null), "API Key");
        fails(() -> new AiRelay.Config(BASE, MODEL, "bad\nvalue", null), "API Key");
        fails(() -> new AiRelay.Config(BASE, " ", KEY, null), "模型");

        Mock text = new Mock();
        check(ask(text.relay(), saved).equals("好\n🐾\"\\/"));
        String prefix = "{\"model\":\"" + MODEL + "\",\"stream\":false,\"max_completion_tokens\":4096,\"messages\":[{\"role\":\"system\",\"content\":\"规则\\n\\\"A\\\"\"},"
                + "{\"role\":\"user\",\"content\":";
        String quoted = "\"问\\\\答\\t🐾\"";
        check(text.sent().equals(prefix + quoted + "}]}"));
        Mock vision = new Mock();
        AiRelay.Image[] images = new AiRelay.Image[12];
        StringBuilder expected = new StringBuilder(prefix + "[{\"type\":\"text\",\"text\":" + quoted + "}");
        for (int i = 0; i < images.length; i++) {
            images[i] = new AiRelay.Image("canvas-" + i, PNG);
            expected.append(",{\"type\":\"text\",\"text\":\"画布 id: canvas-").append(i)
                    .append("\"},{\"type\":\"image_url\",\"image_url\":{\"url\":\"").append(PNG).append("\"}}");
        }
        ask(vision.relay(), saved, images);
        check(vision.sent().equals(expected.append("]}]}").toString()));
        Mock large = new Mock();
        large.relay().ask(config(CHAT, AiModel.DEFAULT, 1_000_000, 4096, "", 0), URL, MODEL,
                "规则", repeated('a', AiRelay.MAX_BYTES - 4096), images);
        check(large.body.size() > 1_100_000 && large.body.size() <= AiRelay.MAX_BYTES && large.closed);

        AiRelay offline = new AiRelay(url -> { throw new AssertionError("Validation must precede open"); });
        fails(() -> ask(offline, null), "配置");
        fails(() -> offline.ask(saved, BASE, MODEL, "", "private", NONE), "变更");
        fails(() -> offline.ask(saved, URL, "other", "", "private", NONE), "变更");
        fails(() -> offline.ask(saved, URL, MODEL, "", repeated('测', 1_100_000), NONE), "3 MiB");
        fails(() -> offline.ask(saved, URL, MODEL, "", repeated('a', AiRelay.MAX_BYTES), NONE), "3 MiB");
        fails(() -> ask(offline, saved, new AiRelay.Image[13]), "12");
        fails(() -> ask(offline, saved, images[0], images[0]), "图片");
        for (String fake : new String[]{"https://img.invalid/1.png", "data:image/png;base64,YWJj", PNG + "\""})
            fails(() -> ask(offline, saved, new AiRelay.Image("x", fake)), "图片");
        offline.cancel(Runnable::run);
        fails(() -> ask(offline, saved), "取消");
        Mock cancel = new Mock();
        AiRelay active = cancel.relay();
        cancel.beforeReply = () -> active.cancel(Runnable::run);
        fails(() -> ask(active, saved), "取消");
        check(cancel.closed && !cancel.read);

        for (int status : new int[]{301, 307, 400, 401, 403, 429, 500}) {
            Mock failure = new Mock();
            failure.status = status;
            failure.reply = KEY;
            fails(() -> ask(failure.relay(), saved), status < 400 ? "重定向" : "");
            check(!failure.read && failure.closed);
        }
        for (String bad : new String[]{"{", "{}", "{\"error\":\"private\"}", OK + "garbage", OK.replace("ignore", "ignored").replace("好", KEY),
                OK.replace("\"choices\"", "\"choices\":[],\"choices\""), OK.replace("\"content\"", "\"delta\""),
                OK.replace("\"usage\"", "\"error\":{\"message\":\"private\"},\"usage\""), OK.replace("stop", "length"),
                repeated('[', 5000), repeated('x', 524289)}) {
            Mock malformed = new Mock();
            malformed.reply = bad;
            fails(() -> ask(malformed.relay(), saved), "回复");
            check(malformed.closed);
        }
        fails(() -> ask(new AiRelay(url -> { throw new SocketTimeoutException(KEY); }), saved), "超时");
        fails(() -> ask(new AiRelay(url -> { throw new IOException("private"); }), saved), "连接");
        protocols();
        models();
        effortRanges();
        editorDrafts();
        versionTwo();
        System.out.println("AiRelayTest OK (" + checks + " checks, offline)");
    }
}
