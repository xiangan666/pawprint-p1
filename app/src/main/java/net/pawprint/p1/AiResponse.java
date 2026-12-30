package net.pawprint.p1;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.SocketTimeoutException;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import net.pawprint.p1.AiRelay.Failure;
import net.pawprint.p1.AiRelay.Protocol;

import static net.pawprint.p1.AiRelay.MAX_REPLY;
import static net.pawprint.p1.AiRelay.invalid;

/** Decodes one already-open response. No reconnection, retry or forwarding of raw server events. */
final class AiResponse {
    interface Delta { void accept(String content, String reasoning); }

    static final class Result {
        final String content, reasoning;
        final Integer inputTokens, outputTokens;
        final String searchStatus;
        final List<Map<String, Object>> sources;

        private Result(AiResponse r) {
            content = r.answer.value.toString();
            reasoning = r.thought.value.toString();
            inputTokens = r.inputTokens;
            outputTokens = r.outputTokens;
            searchStatus = r.search.status();
            sources = r.search.sources();
        }
    }

    // SSE framing and repeated snapshots cost more than the actual text. Bound both separately.
    private static final int MAX_WIRE = 8 * 1024 * 1024, MAX_EVENTS = 65_536;
    private static final String TOO_LONG = "AI 回复过长，请缩小本次任务范围";
    private static final String TRUNCATED = "AI 回复被截断，请提高最大输出或缩小本次任务范围";
    private static final String INTERRUPTED = "AI 流式回复中断，未收到完成标记，请手动重试或关闭流式";
    private final AiRelay relay;
    private final AiSearch search;
    private final Protocol protocol;
    private final Delta delta;
    private final String key;
    private final int[] fallback;
    private final Channel answer = new Channel(), thought = new Channel();
    private Integer inputTokens, outputTokens;
    private int bytes, combinedMatch;

    AiResponse(AiRelay relay, AiRelay.Config config, Delta delta, AiSearch search) {
        this.search = search;
        this.relay = relay;
        this.protocol = config.protocol;
        this.delta = delta;
        key = config.key;
        fallback = new int[key.length()];
        for (int i = 1; i < key.length(); i++) fallback[i] = match(fallback[i - 1], key.charAt(i));
    }

    // Withhold just the suffix that could be the start of a key, across arbitrary frame boundaries.
    // The prefix table keeps this linear even for a long key consisting of repeated characters.
    private int match(int prefix, char c) {
        while (prefix > 0 && c != key.charAt(prefix)) prefix = fallback[prefix - 1];
        return c == key.charAt(prefix) ? prefix + 1 : prefix;
    }

    private final class Channel {
        final StringBuilder value = new StringBuilder();
        private int pending, sent;
        private int outputIndex = -1, partIndex, partStart;

        void append(String fragment) throws Failure {
            if (fragment.isEmpty()) return;
            bytes += fragment.getBytes(StandardCharsets.UTF_8).length;
            if (bytes > MAX_REPLY) throw new Failure(TOO_LONG);
            for (int i = 0; i < fragment.length(); i++) {
                char c = fragment.charAt(i);
                pending = match(pending, c);
                combinedMatch = match(combinedMatch, c);
                if (pending == key.length() || combinedMatch == key.length()) throw invalid();
            }
            value.append(fragment);
        }

        // A Responses .done snapshot covers a single output part, not the entire answer.
        void part(Map<?, ?> frame, String indexKey, boolean finished) throws Failure {
            int output = index(frame, "output_index"), index = index(frame, indexKey);
            if (outputIndex != output || partIndex != index) {
                if (output < outputIndex || (output == outputIndex && index < partIndex)) throw invalid();
                outputIndex = output;
                partIndex = index;
                partStart = value.length();
            }
            if (finished) reconcile(string(frame.get("text")), partStart);
            else append(string(frame.get("delta")));
        }

        // A final cumulative snapshot may include a remaining suffix. Never duplicate prior deltas.
        void snapshot(String full) throws Failure {
            if (!full.isEmpty()) reconcile(full, 0);
        }

        private void reconcile(String full, int start) throws Failure {
            int seen = value.length() - start;
            if (seen > full.length() || !full.startsWith(value.substring(start))) throw invalid();
            append(full.substring(seen));
        }

        String take(boolean complete) {
            // Hold a possible prefix even if the relay divided the echo between the two fields.
            int end = complete ? value.length() : Math.max(sent, value.length() - Math.max(pending, combinedMatch));
            if (end > sent && end < value.length() && Character.isLowSurrogate(value.charAt(end))) end--;
            String text = value.substring(sent, end);
            sent = end;
            return text;
        }
    }

    private void emit(boolean complete) throws Failure {
        if (delta == null) return;
        String text = answer.take(complete), reasoning = thought.take(complete);
        if (text.isEmpty() && reasoning.isEmpty()) return;
        relay.check();
        delta.accept(text, reasoning);
        relay.check();
    }

    Result read(InputStream source, boolean stream) throws IOException {
        BufferedInputStream in = new BufferedInputStream(source);
        // Some intermediaries mislabel JSON as an event stream. Sniff the same connection, never resend.
        in.mark(8196);
        int initial = in.read();
        if (initial == 0xef) {
            if (in.read() != 0xbb || in.read() != 0xbf) throw invalid();
            in.mark(8196);
            initial = in.read();
        }
        for (int i = 0; initial >= 0 && " \r\n\t".indexOf(initial) >= 0; i++) {
            if (i >= 8192) throw invalid();
            relay.check();
            initial = in.read();
        }
        if (initial < 0) throw invalid();
        in.reset();
        boolean sse = stream && initial != '{';
        if (sse) {
            try { events(in); }
            catch (Failure | SocketTimeoutException | CharacterCodingException e) { throw e; }
            catch (IOException interrupted) { relay.check(); throw new Failure(INTERRUPTED); }
        } else {
            Map<?, ?> root = new AiRelay.Json(relay.read(in, false)).parse();
            usage(root);
            if (protocol == Protocol.RESPONSES) responses(root);
            else if (protocol == Protocol.MESSAGES) message(root);
            else chat(root, false);
        }
        relay.check();
        Result result = new Result(this);
        if (result.content.trim().isEmpty()) {
            if (!result.reasoning.trim().isEmpty()) throw new Failure("AI 回复仅含思考内容，没有正文，请调整输出或思考参数后重试");
            throw invalid();
        }
        if (sse) emit(true);
        return result;
    }

    /** Only locally authored errors leave the native layer, even for an HTTP 200 error event. */
    static Failure apiError(Map<?, ?> root) {
        Map<?, ?> error = root.get("error") instanceof Map ? (Map<?, ?>) root.get("error") : root;
        for (Object code : new Object[]{error.get("code"), error.get("type"), error.get("status")}) {
            if ("rate_limit_error".equals(code) || "rate_limit_exceeded".equals(code) || "insufficient_quota".equals(code)
                    || "429".equals(code) || Integer.valueOf(429).equals(code)) return new Failure(AiRelay.LIMITED);
        }
        return new Failure("AI 回复出错，请核对模型、输出和思考参数后重试");
    }

    private void usage(Map<?, ?> root) {
        if (!(root.get("usage") instanceof Map)) return;
        Map<?, ?> usage = (Map<?, ?>) root.get("usage");
        Object in = usage.get(protocol == Protocol.CHAT ? "prompt_tokens" : "input_tokens");
        Object out = usage.get(protocol == Protocol.CHAT ? "completion_tokens" : "output_tokens");
        // Streaming usage is cumulative (Messages sends the input and output in separate events).
        if (in instanceof Integer && (Integer) in >= 0) inputTokens = (Integer) in;
        if (out instanceof Integer && (Integer) out >= 0) outputTokens = (Integer) out;
    }

    private static Map<?, ?> object(Object value) throws Failure {
        if (!(value instanceof Map)) throw invalid();
        return (Map<?, ?>) value;
    }

    private static String string(Object value) throws Failure {
        if (!(value instanceof String)) throw invalid();
        return (String) value;
    }

    private static int index(Map<?, ?> item, String key) throws Failure {
        Object n = item.get(key);
        if (n == null) return 0;
        if (!(n instanceof Integer) || (Integer) n < 0) throw invalid();
        return (Integer) n;
    }

    private static void assistant(Map<?, ?> item) throws Failure {
        if ((item.containsKey("role") && !"assistant".equals(item.get("role"))) || item.get("refusal") != null)
            throw invalid();
    }

    private static void completed(Map<?, ?> item) throws Failure {
        Object status = item.get("status");
        if ("incomplete".equals(status) || item.get("incomplete_details") != null) throw new Failure(TRUNCATED);
        if (item.get("error") != null || "failed".equals(status)) throw apiError(item);
        if (status != null && !"completed".equals(status)) throw invalid();
    }

    private static String blocks(Object raw, String type) throws Failure {
        if (!(raw instanceof List)) throw invalid();
        StringBuilder out = new StringBuilder();
        for (Object item : (List<?>) raw) {
            Map<?, ?> part = object(item);
            if ("refusal".equals(part.get("type"))) throw invalid();
            if (type.equals(part.get("type"))) out.append(string(part.get("text")));
        }
        return out.toString();
    }

    private boolean chatStopped;

    private void chat(Map<?, ?> root, boolean streaming) throws Failure {
        Object choices = root.get("choices");
        if (!(choices instanceof List)) throw invalid();
        List<?> list = (List<?>) choices;
        if (streaming && list.isEmpty()) return; // usage-only tail
        if (list.isEmpty()) throw invalid();
        Map<?, ?> choice = object(list.get(0));
        if (choice.containsKey("index") && !Integer.valueOf(0).equals(choice.get("index"))) return;
        Object stop = choice.get("finish_reason");
        if ("length".equals(stop) || "max_tokens".equals(stop)) throw new Failure(TRUNCATED);
        if (stop != null && !"stop".equals(stop)) throw invalid();
        boolean fragment = streaming && !choice.containsKey("message");
        if (choice.get("server_tool_event") instanceof Map) {
            search.tool(((Map<?, ?>) choice.get("server_tool_event")).get("call"));
            if (fragment && choice.get("delta") == null && stop == null) return;
        }
        Object raw = choice.get(fragment ? "delta" : "message");
        if (raw != null || !fragment || stop == null) {
            Map<?, ?> item = object(raw);
            assistant(item);
            search.chat(item);
            Object reasoning = item.get("reasoning_content");
            if (!(reasoning instanceof String) || ((String) reasoning).isEmpty()) reasoning = item.get("reasoning");
            Object content = item.get("content");
            String text = content == null ? "" : content instanceof String ? (String) content : blocks(content, "text");
            String summary = reasoning instanceof String ? (String) reasoning : "";
            if (fragment) {
                if (chatStopped && (!text.isEmpty() || !summary.isEmpty())) throw invalid();
                thought.append(summary);
                answer.append(text);
            } else {
                thought.snapshot(summary);
                answer.snapshot(text);
            }
        }
        if (stop != null) chatStopped = true;
    }

    private void responses(Map<?, ?> root) throws Failure {
        completed(root);
        Object output = root.get("output");
        if (output == null) {
            // Some relays flatten the final message and summary. A summary setting (e.g. "auto") isn't text.
            Object reasoning = root.get("reasoning");
            if (reasoning instanceof Map && ((Map<?, ?>) reasoning).get("summary") instanceof List)
                thought.snapshot(blocks(((Map<?, ?>) reasoning).get("summary"), "summary_text"));
            if (root.get("output_text") != null) answer.snapshot(string(root.get("output_text")));
            return;
        }
        if (!(output instanceof List)) throw invalid();
        StringBuilder text = new StringBuilder(), summary = new StringBuilder();
        for (Object item : (List<?>) output) {
            Map<?, ?> entry = object(item);
            if ("web_search_call".equals(entry.get("type"))) search.tool(entry);
            else if ("reasoning".equals(entry.get("type"))) {
                // Only public summary_text items. Not encrypted_content, raw text or the request's summary setting.
                if (entry.get("summary") instanceof List) summary.append(blocks(entry.get("summary"), "summary_text"));
            } else if ("message".equals(entry.get("type"))) {
                assistant(entry);
                completed(entry);
                if (!(entry.get("content") instanceof List)) throw invalid();
                int offset = text.codePointCount(0, text.length());
                for (Object block : (List<?>) entry.get("content")) {
                    Map<?, ?> part = object(block);
                    if ("refusal".equals(part.get("type"))) throw invalid();
                    if (!"output_text".equals(part.get("type"))) continue;
                    search.annotations(part.get("annotations"), offset);
                    String piece = string(part.get("text"));
                    text.append(piece);
                    offset += piece.codePointCount(0, piece.length());
                }
            }
        }
        thought.snapshot(summary.toString());
        answer.snapshot(text.toString());
    }

    private static void stopReason(Map<?, ?> item) throws Failure {
        Object stop = item.get("stop_reason");
        if ("max_tokens".equals(stop) || "model_context_window_exceeded".equals(stop)) throw new Failure(TRUNCATED);
        if (stop != null && !"end_turn".equals(stop) && !"stop_sequence".equals(stop)) throw invalid();
    }

    private void message(Map<?, ?> root) throws Failure {
        if (root.containsKey("type") && !"message".equals(root.get("type"))) throw invalid();
        stopReason(root);
        assistant(root);
        if (!(root.get("content") instanceof List)) throw invalid();
        int end = 0;
        for (Object item : (List<?>) root.get("content")) {
            Map<?, ?> part = object(item);
            if ("refusal".equals(part.get("type"))) throw invalid();
            if ("text".equals(part.get("type"))) {
                String piece = string(part.get("text"));
                answer.append(piece);
                end += piece.codePointCount(0, piece.length());
            }
            search.message(part, end);
            if ("thinking".equals(part.get("type")) && part.get("thinking") instanceof String)
                thought.append((String) part.get("thinking"));
        }
    }

    private boolean done;
    private int eventCount, lineCount, sequence = -1;
    private String event = "", id = "", lastId, lastPayload, lastEvent;
    private final StringBuilder data = new StringBuilder();

    private void events(InputStream input) throws IOException {
        ByteArrayOutputStream line = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        boolean cr = false;
        int total = 0;
        while (!done) {
            relay.check();
            int count = input.read(buffer);
            if (count < 0) break;
            if (count == 0 || (total += count) > MAX_WIRE) throw new Failure(TOO_LONG);
            for (int i = 0; i < count && !done; i++) {
                byte b = buffer[i];
                if (b == '\n' || b == '\r') {
                    if (!cr || b != '\n') line(line);
                } else {
                    if (line.size() >= MAX_REPLY) throw new Failure(TOO_LONG);
                    line.write(b);
                }
                cr = b == '\r';
            }
        }
        if (!done && line.size() > 0) line(line);
        if (!done && data.length() > 0) dispatch();
        if (!done && !chatStopped) throw new Failure(INTERRUPTED);
    }

    private void line(ByteArrayOutputStream buffer) throws IOException {
        if (++lineCount > MAX_EVENTS * 8) throw new Failure(TOO_LONG);
        if (buffer.size() == 0) {
            if (data.length() > 0) dispatch();
            data.setLength(0);
            event = id = "";
            return;
        }
        String line = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(buffer.toByteArray())).toString();
        buffer.reset();
        if (line.startsWith(":")) return; // keepalive
        int colon = line.indexOf(':');
        if (colon < 0) return;
        int start = colon + 1;
        if (start < line.length() && line.charAt(start) == ' ') start++;
        String field = line.substring(0, colon), value = line.substring(start);
        if ("event".equals(field)) event = value;
        else if ("id".equals(field) && value.length() <= 128) id = value;
        else if ("data".equals(field)) {
            if (data.length() + value.length() + 1 > MAX_REPLY) throw new Failure(TOO_LONG);
            if (data.length() > 0) data.append('\n');
            data.append(value);
        }
    }

    private void dispatch() throws Failure {
        relay.check();
        if (++eventCount > MAX_EVENTS) throw new Failure(TOO_LONG);
        String payload = data.toString().trim();
        if (payload.isEmpty()) return;
        if ("[DONE]".equals(payload)) {
            if (protocol != Protocol.CHAT) throw new Failure(INTERRUPTED);
            done = true;
            return;
        }
        Map<?, ?> root = new AiRelay.Json(payload).parse();
        if ("error".equals(event)) throw apiError(root);
        // Some relays reuse the same id for an entire stream. Suppress exact replays only.
        if (!id.isEmpty() && id.equals(lastId) && event.equals(lastEvent) && payload.equals(lastPayload)) return;
        lastId = id;
        lastPayload = id.isEmpty() ? null : payload;
        lastEvent = event;
        String type = root.get("type") instanceof String ? (String) root.get("type") : event;
        if (protocol == Protocol.RESPONSES && root.get("sequence_number") instanceof Integer) {
            int current = (Integer) root.get("sequence_number");
            if (current <= sequence) return;
            sequence = current;
        }
        usage(root);
        if (protocol == Protocol.CHAT) chat(root, true);
        else if (protocol == Protocol.RESPONSES) responseEvent(type, root);
        else messageEvent(type, root);
        emit(false);
    }

    private void responseEvent(String type, Map<?, ?> root) throws Failure {
        switch (type) {
            case "response.output_item.done": search.tool(root.get("item")); break;
            case "response.output_text.annotation.added":
                search.annotations(java.util.Collections.singletonList(root.get("annotation")), 0); break;
            case "response.output_text.delta": answer.part(root, "content_index", false); break;
            case "response.reasoning_summary_text.delta": thought.part(root, "summary_index", false); break;
            case "response.output_text.done": answer.part(root, "content_index", true); break;
            case "response.reasoning_summary_text.done": thought.part(root, "summary_index", true); break;
            case "response.completed":
                Map<?, ?> response = root.containsKey("response") ? object(root.get("response")) : root;
                responses(response);
                usage(response);
                done = true;
                break;
            case "response.incomplete": throw new Failure(TRUNCATED);
            case "response.failed": throw apiError(root.get("response") instanceof Map ? (Map<?, ?>) root.get("response") : root);
            case "response.cancelled": case "response.refusal.delta": case "response.refusal.done": throw invalid();
            default: break; // Never forward arbitrary event payloads, including private reasoning fields.
        }
    }

    private final Map<Integer, String> blockTypes = new HashMap<>();

    private void messageEvent(String type, Map<?, ?> root) throws Failure {
        int index = index(root, "index");
        switch (type) {
            case "message_start":
                Map<?, ?> start = object(root.get("message"));
                assistant(start);
                usage(start);
                break;
            case "content_block_start":
                Map<?, ?> part = object(root.get("content_block"));
                String kind = string(part.get("type"));
                blockTypes.put(index, kind);
                if ("text".equals(kind) && part.get("text") instanceof String) answer.append((String) part.get("text"));
                if (search.hosted()) search.message(part, answer.value.codePointCount(0, answer.value.length()));
                if ("thinking".equals(kind) && part.get("thinking") instanceof String) thought.append((String) part.get("thinking"));
                break;
            case "content_block_delta":
                Map<?, ?> fragment = object(root.get("delta"));
                String block = blockTypes.get(index);
                if ("citations_delta".equals(fragment.get("type")) && "text".equals(block))
                    search.annotations(java.util.Collections.singletonList(fragment.get("citation")), answer.value.codePointCount(0, answer.value.length()));
                if ("text_delta".equals(fragment.get("type")) && (block == null || "text".equals(block)))
                    answer.append(string(fragment.get("text")));
                if ("thinking_delta".equals(fragment.get("type")) && (block == null || "thinking".equals(block)))
                    thought.append(string(fragment.get("thinking")));
                break;
            case "content_block_stop": blockTypes.put(index, "closed"); break;
            case "message_delta": stopReason(object(root.get("delta"))); break;
            case "message_stop": done = true; break;
            default: break;
        }
    }
}
