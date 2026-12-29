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

/** One non-streaming call. No Android dependencies so tests can supply an in-memory HTTPS connection. */
final class AiRelay {
    static final int MAX_BYTES = 3 * 1024 * 1024, MAX_IMAGES = 12, TIMEOUT_MS = 120_000;
    private static final int MAX_REPLY = 512 * 1024;
    static final String DEFAULT_ADDRESS = "https://api.binzzz.xyz/v1";
    private static final String PNG = "data:image/png;base64,", MODELS = "/models";
    private static final String BAD_URL = "请填写有效的 HTTPS 地址，不含账号、查询参数或片段";
    private static final String BAD_IMAGE = "画布图片无效，请重新选择画布";
    static final String TOO_LARGE = "发送内容超过 3 MiB，请减少画布或文字";
    static final String TIMEOUT = "AI 请求超时，请稍后重试";
    private static final String TRUNCATED = "AI 回复被截断，请提高最大输出或缩小本次任务范围";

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
            out.writeByte(3);
            out.writeUTF(protocol.name());
            hints.write(out);
            out.writeInt(context);
            out.writeInt(output);
            out.writeUTF(effort);
            out.writeInt(budget);
        }

        // Called on the decrypted byte array. Legacy records have only the three UTF fields.
        static Config read(DataInputStream in) throws IOException {
            String endpoint = in.readUTF(), model = in.readUTF(), key = in.readUTF();
            int version = in.read();
            Config result;
            if (version == -1) result = new Config(endpoint, model, key, null);
            else {
                if (version != 2 && version != 3) throw new IOException();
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

    interface Open { HttpsURLConnection open(URL url) throws IOException; }
    private final Open open;
    private volatile HttpsURLConnection connection;
    private volatile boolean cancelled;

    AiRelay() { this(url -> (HttpsURLConnection) url.openConnection()); }
    AiRelay(Open open) { this.open = open; }

    void cancel(Executor closer) {
        cancelled = true;
        HttpsURLConnection pending = connection;
        if (pending != null) closer.execute(() -> disconnect(pending));
    }

    private static void disconnect(HttpsURLConnection conn) {
        try { conn.disconnect(); } catch (RuntimeException ignored) { }
    }

    private void check() throws Failure {
        if (cancelled || Thread.currentThread().isInterrupted()) throw new Failure("已取消 AI 请求");
    }

    String ask(Config saved, String endpoint, String model, String system, String text, Image[] images) throws Failure {
        check();
        if (saved == null) throw new Failure("请先配置 AI 中转站");
        if (!saved.endpoint.equals(endpoint) || !saved.model.equals(model))
            throw new Failure("中转站或模型已变更，请核对后重新发送");
        Map<?, ?> root = exchange(saved, body(saved, system, text, images));
        String answer = Reply.content(root, saved.protocol);
        check();
        if (answer.contains(saved.key)) throw invalid();
        return answer;
    }

    Map<String, AiModel> models(Access access) throws Failure {
        check();
        Map<String, AiModel> models = AiModel.parse(exchange(access, null), access.key, access.protocol);
        check();
        return models;
    }

    private Map<?, ?> exchange(Access access, byte[] body) throws Failure {
        boolean listing = body == null;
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
                conn.setRequestProperty("Accept", "application/json");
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
                check();
                if (status == 401 || status == 403) throw new Failure("中转站拒绝访问，请检查 API Key 和模型权限");
                if (status == 429) throw new Failure("请求过于频繁或额度不足，请稍后再试");
                if (status >= 300 && status < 400) throw new Failure("中转站返回重定向，请填写最终 HTTPS 地址");
                if (listing && (status == 404 || status == 405)) throw new Failure("中转站未提供模型列表，请手动填写模型 ID");
                if (status == 400 || status == 422) throw new Failure("中转站拒绝请求，请核对协议、模型、图片与输出／思考参数");
                if (status == 404) throw new Failure("请求路径或模型不存在，请检查协议和地址");
                if (status == 413) throw new Failure("中转站的输入上限较低，请减少画布或文字");
                if (status < 200 || status >= 300) throw new Failure("中转站请求失败，请检查地址、模型和服务状态");
                try (InputStream in = conn.getInputStream()) {
                    String json = read(in, listing);
                    check();
                    try { return new Reply(json).parse(); }
                    catch (Failure malformed) {
                        if (listing) throw new Failure("模型列表格式无效，可手动填写模型 ID");
                        throw malformed;
                    }
                }
            } finally {
                connection = null;
                disconnect(conn);
            }
        } catch (Failure e) { throw e; }
        catch (SocketTimeoutException e) { check(); throw new Failure(TIMEOUT); }
        catch (CharacterCodingException e) { throw new Failure(listing ? "模型列表编码无效" : "AI 回复编码无效"); }
        catch (IOException | RuntimeException e) {
            check();
            throw new Failure("连接 AI 中转站失败，请检查网络和 HTTPS 地址");
        }
    }

    // Local budget only. Estimate plain text separately from image tiles, not the Base64 payload.
    private static int tokens(String text) {
        int quarters = 0;
        for (int i = 0; i < text.length(); i++) quarters += text.charAt(i) < 128 ? 1 : 4;
        return (quarters + 3) / 4;
    }

    private static byte[] body(Config saved, String system, String text, Image[] images) throws Failure {
        if (system == null || text == null || text.trim().isEmpty() || images == null || images.length > MAX_IMAGES)
            throw new Failure("请检查发送文字和画布数量（最多 12 张）");
        long total = (long) system.length() + text.length();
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
        json.append(",\"stream\":false,\"").append(protocol.outputField).append("\":").append(saved.output);
        if (!saved.effort.isEmpty()) {
            if (protocol == Protocol.CHAT) json.append(",\"reasoning_effort\":\"").append(saved.effort).append('"');
            else json.append(",\"reasoning\":{\"effort\":\"").append(saved.effort).append("\"}");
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
                quote(json, "画布 id: " + image.id);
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

    private static void quote(StringBuilder out, String value) throws Failure {
        out.append('"');
        for (int i = 0; i < value.length(); i++) {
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

    private String read(InputStream in, boolean listing) throws IOException {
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

    private static Failure invalid() { return new Failure("未收到有效的 AI 文字回复，请核对协议和模型"); }

    /** Strict, bounded JSON for both the dependency-free JVM suite and Android. */
    private static final class Reply {
        private static final Pattern NUMBER = Pattern.compile("-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?");
        private final String json;
        private int at, nodes;

        Reply(String json) { this.json = json; }

        Map<?, ?> parse() throws Failure {
            Map<?, ?> root = object(value(0));
            if (peek() != -1 || root.get("error") != null || "error".equals(root.get("type"))) throw invalid();
            return root;
        }

        static String content(Map<?, ?> root, Protocol protocol) throws Failure {
            if (protocol == Protocol.RESPONSES) {
                completed(root);
                Object output = root.get("output");
                if (output == null) return text(root.get("output_text"));
                if (!(output instanceof List)) throw invalid();
                StringBuilder out = new StringBuilder();
                for (Object item : (List<?>) output) {
                    Map<?, ?> entry = object(item);
                    if (!"message".equals(entry.get("type"))) continue;
                    assistant(entry);
                    completed(entry);
                    blocks(out, entry.get("content"), "output_text");
                }
                return text(out.toString());
            }
            if (protocol == Protocol.MESSAGES) {
                if (root.containsKey("type") && !"message".equals(root.get("type"))) throw invalid();
                Object stop = root.get("stop_reason");
                if ("max_tokens".equals(stop) || "model_context_window_exceeded".equals(stop)) throw new Failure(TRUNCATED);
                if (stop != null && !"end_turn".equals(stop) && !"stop_sequence".equals(stop)) throw invalid();
                assistant(root);
                StringBuilder out = new StringBuilder();
                blocks(out, root.get("content"), "text");
                return text(out.toString());
            }
            Object choices = root.get("choices");
            if (!(choices instanceof List) || ((List<?>) choices).isEmpty()) throw invalid();
            Map<?, ?> first = object(((List<?>) choices).get(0));
            Object reason = first.get("finish_reason");
            if ("length".equals(reason)) throw new Failure(TRUNCATED);
            if (reason != null && !"stop".equals(reason)) throw invalid();
            Map<?, ?> message = object(first.get("message"));
            assistant(message);
            Object answer = message.get("content");
            if (answer instanceof String) return text(answer);
            StringBuilder out = new StringBuilder();
            blocks(out, answer, "text");
            return text(out.toString());
        }

        private static void completed(Map<?, ?> item) throws Failure {
            Object status = item.get("status");
            if ("incomplete".equals(status) || item.get("incomplete_details") != null) throw new Failure(TRUNCATED);
            if (status != null && !"completed".equals(status)) throw invalid();
        }

        private static void assistant(Map<?, ?> message) throws Failure {
            if ((message.containsKey("role") && !"assistant".equals(message.get("role")))
                    || message.get("refusal") != null) throw invalid();
        }

        private static String text(Object value) throws Failure {
            if (!(value instanceof String) || ((String) value).trim().isEmpty()) throw invalid();
            return (String) value;
        }

        private static void blocks(StringBuilder out, Object raw, String type) throws Failure {
            if (!(raw instanceof List)) throw invalid();
            for (Object item : (List<?>) raw) {
                Map<?, ?> part = object(item);
                if ("refusal".equals(part.get("type"))) throw invalid();
                if (!type.equals(part.get("type"))) continue;
                if (!(part.get("text") instanceof String)) throw invalid();
                out.append(part.get("text"));
            }
        }

        private static Map<?, ?> object(Object raw) throws Failure {
            if (!(raw instanceof Map)) throw invalid();
            return (Map<?, ?>) raw;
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
            // Token limits must be positive integers. Never truncate fractions or wrap overflows.
            if (number.end() - number.start() <= 8) {
                try { return Integer.valueOf(number.group()); }
                catch (NumberFormatException ignored) { }
            }
            return 0;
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
