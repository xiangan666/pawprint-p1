package net.pawprint.p1;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executor;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;

/** One model exchange per action. A separate search is only issued on an explicit, reviewed request. */
final class AiRelay {
    static final int MAX_BYTES = 3 * 1024 * 1024, MAX_IMAGES = 12, TIMEOUT_MS = 120_000;
    static final int MAX_HISTORY = 40, MAX_REPLY = 512 * 1024;
    private static final String PNG = "data:image/png;base64,", MODELS = "/models";
    private static final String BAD_URL = "请填写有效的 HTTPS 地址，不含账号、查询参数或片段";
    private static final String BAD_IMAGE = "图片无效，请重新选择画布或附件";
    static final String TOO_LARGE = "发送内容超过 3 MiB，请减少图片或文字";
    static final String TIMEOUT = "AI 请求超时，请稍后重试";
    static final String LIMITED = "请求过于频繁或额度不足，请稍后再试";

    enum Protocol {
        CHAT("OpenAI Chat Completions", "/chat/completions", "max_completion_tokens"),
        RESPONSES("OpenAI Responses", "/responses", "max_output_tokens"),
        MESSAGES("Anthropic Messages", "/messages", "max_tokens");

        final String label, path, outputField;
        Protocol(String label, String path, String outputField) {
            this.label = label;
            this.path = path;
            this.outputField = outputField;
        }
        @Override public String toString() { return label; }
    }

    /** Only fixed local messages may cross the bridge. */
    static final class Failure extends IOException {
        private static final long serialVersionUID = 1L;
        Failure(String message) { super(message); }
    }

    static boolean fits(String envelope) {
        return envelope.length() <= MAX_BYTES / 3 || (envelope.length() <= MAX_BYTES
                && envelope.getBytes(StandardCharsets.UTF_8).length <= MAX_BYTES);
    }

    static String endpoint(String input) throws Failure {
        return endpoint(input, Protocol.CHAT);
    }

    static String endpoint(String input, Protocol protocol) throws Failure {
        if (input == null || input.length() > 1024 || protocol == null) throw new Failure(BAD_URL);
        try {
            URI uri = new URI(input.trim());
            String host = uri.getHost(), path = uri.getRawPath();
            int port = uri.getPort();
            if (!"https".equalsIgnoreCase(uri.getScheme()) || host == null || host.isEmpty() || host.contains("%")
                    || uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null
                    || port == 0 || port > 65535 || uri.getRawAuthority().endsWith(":")
                    || path == null || !path.matches("[A-Za-z0-9._~:/-]*") || path.contains("//"))
                throw new Failure(BAD_URL);
            for (String segment : path.split("/")) {
                if (segment.equals(".") || segment.equals("..")) throw new Failure(BAD_URL);
            }
            if (path.endsWith("/")) path = path.substring(0, path.length() - 1);
            // Preserve a custom prefix on a pasted full URL, even when changing protocols.
            String suffix = path.endsWith(MODELS) ? MODELS : null;
            for (Protocol known : Protocol.values()) if (path.endsWith(known.path)) suffix = known.path;
            if (suffix != null) path = path.substring(0, path.length() - suffix.length());
            else if (!path.endsWith("/v1")) path += "/v1";
            String result = "https://" + host.toLowerCase(Locale.ROOT) + (port < 0 ? "" : ":" + port)
                    + path + protocol.path;
            if (result.length() > 1024) throw new Failure(BAD_URL);
            return result;
        } catch (URISyntaxException e) { throw new Failure(BAD_URL); }
    }

    static String base(String endpoint, Protocol protocol) {
        return endpoint.substring(0, endpoint.length() - protocol.path.length());
    }

    /** Discovery needs credentials, but never needs a model or any content from the page. */
    static class Access {
        final Protocol protocol;
        final String endpoint, key;

        Access(String address, Protocol protocol, String inputKey, Config previous) throws Failure {
            this.protocol = protocol;
            endpoint = endpoint(address, protocol);
            String value = inputKey == null ? "" : inputKey.trim();
            if (value.isEmpty() && previous != null) {
                if (!endpoint.equals(previous.endpoint)) throw new Failure("地址已变更，请重新输入 API Key");
                value = previous.key;
            }
            if (!value.matches("[!-~]{1,4096}")) throw new Failure("请填写有效的 API Key，不含空格或换行");
            key = value;
            if (endpoint.contains(key) || (previous != null && endpoint.contains(previous.key)))
                throw new Failure("请勿把 API Key 填入地址");
        }

        String modelsUrl() { return base(endpoint, protocol) + MODELS; }

        // The separate search credential never inherits the current model endpoint or key.
        private Access(String searchKey) throws Failure {
            protocol = Protocol.CHAT;
            endpoint = AiSearch.API;
            if (!searchKey.matches("[!-~]{1,4096}")) throw new Failure("请检查独立搜索密钥");
            key = searchKey;
        }
    }

    static final class Config extends Access {
        final String model, effort;
        final int context, output, budget;
        final AiModel hints;

        Config(String address, String modelName, String inputKey, Config previous) throws Failure {
            this(address, Protocol.CHAT, modelName, inputKey, previous, AiModel.DEFAULT,
                    AiModel.DEFAULT.context(), AiModel.DEFAULT.output(), "", 0);
        }

        Config(String address, Protocol protocol, String modelName, String inputKey, Config previous,
                AiModel hints, int context, int output, String effort, int budget) throws Failure {
            super(address, protocol, inputKey, previous);
            model = modelName == null ? "" : modelName.trim();
            if (!AiModel.validId(model)) throw new Failure("请填写有效的模型名称");
            if (model.contains(key) || (previous != null && model.contains(previous.key)))
                throw new Failure("请勿把 API Key 填入模型名称");
            if (hints == null) throw new Failure("模型参数无效，请重新选择模型");
            hints.validate(protocol, context, output, effort, budget);
            this.hints = hints;
            this.context = context;
            this.output = output;
            this.effort = effort;
            this.budget = budget;
        }

        void write(DataOutputStream out) throws IOException {
            out.writeUTF(endpoint);
            out.writeUTF(model);
            out.writeUTF(key);
            // 保持无视觉声明的 v3 记录原样；有声明的记录增加一字节。
            out.writeByte(hints.vision == null ? 3 : 4);
            out.writeUTF(protocol.name());
            hints.write(out);
            out.writeInt(context);
            out.writeInt(output);
            out.writeUTF(effort);
            out.writeInt(budget);
        }

        // Only the one-time importer may decode old single-connection records.
        static Config read(DataInputStream in) throws IOException { return decode(in, true); }
        static Config readCurrent(DataInputStream in) throws IOException { return decode(in, false); }
        private static Config decode(DataInputStream in, boolean upgrade) throws IOException {
            String endpoint = in.readUTF(), model = in.readUTF(), key = in.readUTF();
            int version = in.read();
            if (!upgrade && version != 3 && version != 4) throw new IOException();
            Config result;
            if (version == -1) result = new Config(endpoint, model, key, null);
            else {
                if (version != 2 && version != 3 && version != 4) throw new IOException();
                Protocol protocol;
                try { protocol = Protocol.valueOf(in.readUTF()); }
                catch (IllegalArgumentException invalid) { throw new IOException(); }
                result = new Config(endpoint, protocol, model, key, null, AiModel.read(in, version),
                        in.readInt(), in.readInt(), in.readUTF(), in.readInt());
            }
            if (in.read() != -1 || !result.endpoint.equals(endpoint)) throw new IOException();
            return result;
        }

        boolean sameAs(Config other) {
            return other != null && endpoint.equals(other.endpoint) && model.equals(other.model)
                    && key.equals(other.key) && protocol == other.protocol && hints.sameAs(other.hints)
                    && context == other.context && output == other.output && budget == other.budget
                    && effort.equals(other.effort);
        }
    }

    static final class Image {
        final String id, png;
        Image(String id, String png) { this.id = id; this.png = png; }

        int estimate() throws Failure {
            if (id == null || id.trim().isEmpty() || id.length() > 128 || !id.matches("[^\\p{Cntrl}]+")
                    || png == null || !png.startsWith(PNG) || png.length() > MAX_BYTES)
                throw new Failure(BAD_IMAGE);
            byte[] bytes;
            try { bytes = Base64.getDecoder().decode(png.substring(PNG.length())); }
            catch (IllegalArgumentException malformed) { throw new Failure(BAD_IMAGE); }
            // Never fetch image URLs or inflate pixel data here. Check PNG signature and IHDR.
            ByteBuffer header = ByteBuffer.wrap(bytes);
            if (bytes.length < 33 || header.getLong() != 0x89504e470d0a1a0aL || header.getInt() != 13
                    || header.getInt() != 0x49484452) throw new Failure(BAD_IMAGE);
            int width = header.getInt(), height = header.getInt();
            if (width < 1 || height < 1 || width > 4096 || height > 4096) throw new Failure(BAD_IMAGE);
            return 85 + 170 * ((width + 511) / 512) * ((height + 511) / 512) + tokens(id) + 8;
        }
    }

    static final class Turn {
        final String role, text;
        Turn(String role, String text) { this.role = role; this.text = text; }
    }

    interface Open { HttpsURLConnection open(URL url) throws IOException; }
    private final Open open;
    private volatile HttpsURLConnection connection;
    private volatile boolean cancelled;

    AiRelay() { this(url -> (HttpsURLConnection) url.openConnection()); }
    AiRelay(Open open) { this.open = open; }
    java.util.function.Consumer<String> diagnostic = fact -> {};

    void cancel(Executor closer) {
        cancelled = true;
        HttpsURLConnection pending = connection;
        if (pending != null) closer.execute(() -> disconnect(pending));
    }

    private static void disconnect(HttpsURLConnection conn) {
        try { conn.disconnect(); } catch (RuntimeException ignored) { }
    }

    void check() throws Failure {
        if (cancelled || Thread.currentThread().isInterrupted()) throw new Failure("已取消 AI 请求");
    }

    String ask(Config saved, String endpoint, String model, String system, String text, Image[] images) throws Failure {
        return ask(saved, endpoint, model, system, text, images, new Turn[0], false, false, null).content;
    }

    AiResponse.Result ask(Config saved, String endpoint, String model, String system, String text, Image[] images,
                          Turn[] history, boolean stream, boolean summary, AiResponse.Delta delta) throws Failure {
        return ask(saved, endpoint, model, system, text, images, history, stream, summary, delta, "", "", "");
    }

    AiResponse.Result ask(Config saved, String endpoint, String model, String system, String text, Image[] images,
                          Turn[] history, boolean stream, boolean summary, AiResponse.Delta delta,
                          String mode, String query, String searchKey) throws Failure {
        check();
        if (saved == null) throw new Failure("请先配置 AI 中转站");
        if (!saved.endpoint.equals(endpoint) || !saved.model.equals(model))
            throw new Failure("中转站或模型已变更，请核对后重新发送");
        AiSearch search = new AiSearch(mode, saved.key, searchKey);
        byte[] body = body(saved, system, text, images, history, stream, summary, search);
        if (search.separate()) {
            byte[] keywords = search.query(query);
            String refs = exchange(new Access(searchKey), keywords, false, in -> search.reference(read(in, false)));
            check();
            body = body(saved, system, refs + text, images, history, stream, summary, search);
        }
        return exchange(saved, body, stream, in -> new AiResponse(this, saved, delta, search).read(in, stream), search.hosted());
    }

    Map<String, AiModel> models(Access access) throws Failure {
        Map<?, ?> root = exchange(access, null, false, in -> {
            String json = read(in, true);
            check();
            try { return new Json(json).parse(); }
            catch (Failure malformed) { throw new Failure("模型列表格式无效，可手动填写模型 ID"); }
        });
        Map<String, AiModel> models = AiModel.parse(root, access.key, access.protocol);
        check();
        return models;
    }

    private interface Reader<T> { T read(InputStream input) throws IOException; }

    private <T> T exchange(Access access, byte[] body, boolean stream, Reader<T> reader) throws Failure {
        return exchange(access, body, stream, reader, false);
    }

    private <T> T exchange(Access access, byte[] body, boolean stream, Reader<T> reader, boolean hosted) throws Failure {
        boolean listing = body == null;
        boolean separate = AiSearch.API.equals(access.endpoint);
        long started=System.nanoTime();String phase=separate?"SEARCH":listing?"MODELS":"MODEL";
        diagnostic.accept(phase+" BEGIN "+access.protocol+" stream="+stream+" bytes="+(body==null?0:body.length));
        try {
            check();
            // Only the native configuration supplies the URL, never a page or a response header.
            HttpsURLConnection conn = open.open(new URL(listing ? access.modelsUrl() : access.endpoint));
            connection = conn;
            try {
                check();
                conn.setInstanceFollowRedirects(false);
                conn.setUseCaches(false);
                conn.setConnectTimeout(12_000);
                conn.setReadTimeout(listing ? 20_000 : 90_000);
                conn.setRequestMethod(listing ? "GET" : "POST");
                conn.setRequestProperty("Accept", stream ? "text/event-stream, application/json" : "application/json");
                if (access.protocol == Protocol.MESSAGES) {
                    conn.setRequestProperty("x-api-key", access.key);
                    conn.setRequestProperty("anthropic-version", "2023-06-01");
                } else conn.setRequestProperty("Authorization", "Bearer " + access.key);
                if (!listing) {
                    conn.setDoOutput(true);
                    conn.setFixedLengthStreamingMode(body.length);
                    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    check();
                    try (OutputStream out = conn.getOutputStream()) {
                        for (int offset = 0; offset < body.length; offset += 16384) {
                            check();
                            out.write(body, offset, Math.min(16384, body.length - offset));
                        }
                    }
                }
                check();
                int status = conn.getResponseCode();
                diagnostic.accept(phase+" HTTP="+status+" "+((System.nanoTime()-started)/1000000)+"ms");
                check();
                if (separate && (status < 200 || status >= 300)) throw new Failure(status == 401 || status == 403
                        ? "DeepSeek 独立搜索密钥无效或权限不足，未请求模型" : "DeepSeek 搜索失败（" + status + "），未请求模型，请检查额度或稍后重试");
                if (hosted && (status == 400 || status == 422)) throw new Failure(AiSearch.NATIVE_ERROR);
                if (status == 401 || status == 403) throw new Failure("中转站拒绝访问，请检查 API Key 和模型权限");
                if (status == 429) throw new Failure(LIMITED);
                if (status >= 300 && status < 400) throw new Failure("中转站返回重定向，请填写最终 HTTPS 地址");
                if (listing && (status == 404 || status == 405)) throw new Failure("中转站未提供模型列表，请手动填写模型 ID");
                if (status == 400 || status == 422) throw new Failure("中转站拒绝请求，请核对协议、模型、图片与输出／思考参数，或关闭流式后重试");
                if (status == 404) throw new Failure("请求路径或模型不存在，请检查协议和地址");
                if (status == 413) throw new Failure("中转站的输入上限较低，请减少画布或文字");
                if (status < 200 || status >= 300) throw new Failure("中转站请求失败，请检查地址、模型和服务状态");
                try (InputStream in = conn.getInputStream()) {
                    T result = reader.read(in);
                    check();
                    return result;
                }
            } finally {
                connection = null;
                disconnect(conn);
            }
        } catch (Failure e) { throw e; }
        catch (SocketTimeoutException e) { diagnostic.accept(phase+" ERROR TIMEOUT");check(); throw new Failure(separate ? "DeepSeek 搜索超时，未请求模型" : TIMEOUT); }
        catch (CharacterCodingException e) { throw new Failure(listing ? "模型列表编码无效" : "AI 回复编码无效"); }
        catch (IOException | RuntimeException e) {
            check();
            diagnostic.accept(phase+" ERROR "+e.getClass().getSimpleName());
            if (separate) throw new Failure("DeepSeek 搜索连接失败，未请求模型");
            throw new Failure("连接 AI 中转站失败，请检查网络和 HTTPS 地址");
        }
    }

    // Local budget only. Estimate plain text separately from image tiles, not the Base64 payload.
    private static int tokens(String text) {
        int quarters = 0;
        for (int i = 0; i < text.length(); i++) quarters += text.charAt(i) < 128 ? 1 : 4;
        return (quarters + 3) / 4;
    }

    private static byte[] body(Config saved, String system, String text, Image[] images, Turn[] history,
                               boolean stream, boolean summary, AiSearch search) throws Failure {
        if (system == null || text == null || text.trim().isEmpty() || images == null || images.length > MAX_IMAGES)
            throw new Failure("请检查发送文字和图片数量（最多 12 张）");
        if (images.length > 0 && Boolean.FALSE.equals(saved.hints.vision))
            throw new Failure("当前模型不支持图片，请切换到视觉模型");
        if (history == null || history.length > MAX_HISTORY || history.length % 2 != 0)
            throw new Failure("对话历史需为完整问答，最多 20 轮");
        int historyChars = 0;
        for (int i = 0; i < history.length; i++) {
            Turn turn = history[i];
            if (turn == null || !(i % 2 == 0 ? "user" : "assistant").equals(turn.role)
                    || turn.text == null || turn.text.trim().isEmpty()) throw new Failure("对话历史格式无效");
            if (turn.text.length() > 100_000 - historyChars) throw new Failure("对话历史过长，请减少上下文");
            historyChars += turn.text.length();
        }
        long total = (long) system.length() + text.length() + historyChars;
        for (Image image : images) {
            if (image == null || image.png == null) throw new Failure(BAD_IMAGE);
            total += image.png.length();
        }
        if (total > MAX_BYTES) throw new Failure(TOO_LARGE);
        Protocol protocol = saved.protocol;
        int estimate = 16 + tokens(system) + tokens(text);
        StringBuilder json = new StringBuilder((int) total + 2048);
        json.append("{\"model\":");
        quote(json, saved.model);
        String output = search.deepseek() && protocol == Protocol.CHAT ? "max_tokens" : protocol.outputField;
        json.append(",\"stream\":").append(stream).append(",\"").append(output).append("\":").append(saved.output);
        json.append(search.parameters(protocol));
        if (protocol == Protocol.CHAT) {
            if (stream) json.append(",\"stream_options\":{\"include_usage\":true}");
            if (search.deepseek() && "none".equals(saved.effort)) json.append(",\"thinking\":{\"type\":\"disabled\"}");
            else if (!saved.effort.isEmpty()) json.append(",\"reasoning_effort\":\"").append(saved.effort).append('"');
        } else if (protocol == Protocol.RESPONSES) {
            boolean requestSummary = summary && !search.deepseek() && !Boolean.FALSE.equals(saved.hints.reasoning) && !"none".equals(saved.effort);
            if (!saved.effort.isEmpty() || requestSummary) {
                json.append(",\"reasoning\":{");
                if (!saved.effort.isEmpty()) json.append("\"effort\":\"").append(saved.effort).append('"');
                if (requestSummary) {
                    if (!saved.effort.isEmpty()) json.append(',');
                    json.append("\"summary\":\"auto\"");
                }
                json.append('}');
            }
        } else if (saved.budget > 0) {
            json.append(",\"thinking\":{\"type\":\"enabled\",\"budget_tokens\":").append(saved.budget).append('}');
        }
        if (protocol == Protocol.CHAT) json.append(",\"messages\":[{\"role\":\"system\",\"content\":");
        else if (protocol == Protocol.RESPONSES) json.append(",\"instructions\":");
        else json.append(",\"system\":");
        quote(json, system);
        if (protocol == Protocol.CHAT) json.append("},");
        else if (protocol == Protocol.RESPONSES) json.append(",\"input\":[");
        else json.append(",\"messages\":[");
        for (Turn turn : history) {
            estimate += 8 + tokens(turn.text);
            json.append("{\"role\":\"").append(turn.role).append("\",\"content\":");
            quote(json, turn.text);
            json.append("},");
        }
        json.append("{\"role\":\"user\",\"content\":");
        if (images.length == 0) {
            quote(json, text);
        } else {
            Set<String> ids = new HashSet<>();
            String part = protocol == Protocol.RESPONSES ? "{\"type\":\"input_text\",\"text\":" : "{\"type\":\"text\",\"text\":";
            json.append('[').append(part);
            quote(json, text);
            json.append('}');
            for (Image image : images) {
                estimate += image.estimate();
                if (!ids.add(image.id)) throw new Failure(BAD_IMAGE);
                json.append(',').append(part);
                quote(json, (image.id.startsWith("attachment-") ? "用户附件（非画布） id: " : "画布 id: ") + image.id);
                if (protocol == Protocol.CHAT)
                    json.append("},{\"type\":\"image_url\",\"image_url\":{\"url\":\"").append(image.png).append("\"}}");
                else if (protocol == Protocol.RESPONSES)
                    json.append("},{\"type\":\"input_image\",\"image_url\":\"").append(image.png).append("\"}");
                else json.append("},{\"type\":\"image\",\"source\":{\"type\":\"base64\",\"media_type\":\"image/png\",\"data\":\"")
                        .append(image.png, PNG.length(), image.png.length()).append("\"}}");
            }
            json.append(']');
        }
        byte[] bytes = json.append("}]}").toString().getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_BYTES) throw new Failure(TOO_LARGE);
        if (estimate + saved.output > saved.context) throw new Failure("输入估算 " + estimate + " + 最大输出 "
                + saved.output + " 超过上下文 " + saved.context + " token，请减少内容或调整设置");
        return bytes;
    }

    static void quote(StringBuilder out, String value) throws Failure {
        out.append('"');
        for (int i = 0; i < value.length(); i++) {
            if (out.length() > MAX_BYTES) throw new Failure(TOO_LARGE);
            char c = value.charAt(i);
            int escape = "\"\\\b\f\n\r\t".indexOf(c);
            if (escape >= 0) out.append('\\').append("\"\\bfnrt".charAt(escape));
            else if (c < 32) out.append("\\u00").append(Character.forDigit(c >> 4, 16)).append(Character.forDigit(c & 15, 16));
            else if (Character.isSurrogate(c)) {
                if (i + 1 == value.length() || !Character.isSurrogatePair(c, value.charAt(i + 1))) throw new Failure("发送文字编码无效");
                out.append(c).append(value.charAt(++i));
            } else out.append(c);
        }
        out.append('"');
    }

    String read(InputStream in, boolean listing) throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int max = listing ? 2 * 1024 * 1024 : MAX_REPLY;
        while (true) {
            check();
            int count = in.read(buffer);
            if (count < 0) break;
            if (count == 0 || body.size() + count > max)
                throw new Failure(listing ? "模型列表过长，请手动填写模型 ID" : "AI 回复过长，请缩小本次任务范围");
            body.write(buffer, 0, count);
        }
        return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(body.toByteArray())).toString();
    }

    static Failure invalid() { return new Failure("未收到有效的 AI 文字回复，请核对协议和模型"); }

    /** Strict, bounded JSON for both the dependency-free JVM suite and Android. */
    static final class Json {
        private static final Pattern NUMBER = Pattern.compile("-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?");
        private final String json;
        private int at, nodes;

        Json(String json) { this.json = json; }

        Map<?, ?> parse() throws Failure {
            Object root = value(0);
            if (peek() != -1 || !(root instanceof Map)) throw invalid();
            Map<?, ?> fields = (Map<?, ?>) root;
            if (fields.get("error") != null || "error".equals(fields.get("type"))) throw AiResponse.apiError(fields);
            return fields;
        }

        private int peek() {
            while (at < json.length() && " \t\r\n".indexOf(json.charAt(at)) >= 0) at++;
            return at == json.length() ? -1 : json.charAt(at);
        }

        private boolean take(char c) {
            if (peek() != c) return false;
            at++;
            return true;
        }

        private Object value(int depth) throws Failure {
            if (depth > 20 || ++nodes > 32_000) throw invalid();
            if (take('{')) {
                Map<String, Object> fields = new HashMap<>();
                if (take('}')) return fields;
                do {
                    String key = string();
                    if (fields.containsKey(key) || !take(':')) throw invalid();
                    fields.put(key, value(depth + 1));
                } while (take(','));
                if (!take('}')) throw invalid();
                return fields;
            }
            if (take('[')) {
                List<Object> items = new ArrayList<>();
                if (take(']')) return items;
                do { items.add(value(depth + 1)); } while (take(','));
                if (!take(']')) throw invalid();
                return items;
            }
            if (peek() == '"') return string();
            if (json.startsWith("null", at)) { at += 4; return null; }
            if (json.startsWith("true", at)) { at += 4; return true; }
            if (json.startsWith("false", at)) { at += 5; return false; }
            java.util.regex.Matcher number = NUMBER.matcher(json).region(at, json.length());
            if (!number.lookingAt()) throw invalid();
            at = number.end();
            // Unknown or invalid token counts are not zero. Never truncate fractions or wrap overflows.
            if (number.end() - number.start() <= 10) {
                try { return Integer.valueOf(number.group()); }
                catch (NumberFormatException ignored) { }
            }
            return Double.NaN;
        }

        private String string() throws Failure {
            if (!take('"')) throw invalid();
            StringBuilder out = new StringBuilder();
            boolean high = false;
            while (at < json.length()) {
                char c = json.charAt(at++);
                if (c == '"' && !high) return out.toString();
                if (c < 32) throw invalid();
                if (c == '\\') {
                    if (at == json.length()) throw invalid();
                    char code = json.charAt(at++);
                    if (code == 'u') {
                        if (at + 4 > json.length()) throw invalid();
                        c = 0;
                        for (int i = 0; i < 4; i++) {
                            int digit = "0123456789abcdef".indexOf(Character.toLowerCase(json.charAt(at++)));
                            if (digit < 0) throw invalid();
                            c = (char) (c * 16 + digit);
                        }
                    } else {
                        int escape = "\"\\/bfnrt".indexOf(code);
                        if (escape < 0) throw invalid();
                        c = "\"\\/\b\f\n\r\t".charAt(escape);
                    }
                }
                if (high != Character.isLowSurrogate(c)) throw invalid();
                high = Character.isHighSurrogate(c);
                out.append(c);
            }
            throw invalid();
        }
    }
}
