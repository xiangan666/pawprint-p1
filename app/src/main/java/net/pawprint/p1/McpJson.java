package net.pawprint.p1;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 严格校验后按原始区间传递参数对象，不让宽松解析、重复字段或数字转换改变工具含义。 */
final class McpJson {
    static final class Obj {
        private final Map<String, Object> fields = new HashMap<>();
        private final int start;
        private int end;

        Obj(int start) { this.start = start; }
        Object get(String key) { return fields.get(key); }
        boolean has(String key) { return fields.containsKey(key); }
        String raw(String source) { return source.substring(start, end); }
    }

    private static final Pattern NUMBER = Pattern.compile("-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?");
    private final String source;
    private final Matcher number;
    private final int maxNodes;
    private int at, nodes;

    private McpJson(String text, int maxNodes) {
        source = text;
        number = NUMBER.matcher(text);
        this.maxNodes = maxNodes;
    }

    static Object parse(String text, int maxNodes) {
        McpJson reader = new McpJson(text, maxNodes);
        Object value = reader.value(0);
        if (reader.peek() != -1) throw new IllegalArgumentException();
        return value;
    }

    private int peek() {
        while (at < source.length() && " \t\r\n".indexOf(source.charAt(at)) >= 0) at++;
        return at < source.length() ? source.charAt(at) : -1;
    }

    private boolean take(char c) {
        if (peek() != c) return false;
        at++;
        return true;
    }

    private Object value(int depth) {
        if (depth > 32 || ++nodes > maxNodes) throw new IllegalArgumentException();
        if (take('{')) {
            Obj object = new Obj(at - 1);
            if (!take('}')) {
                do {
                    String key = string();
                    if (object.has(key) || !take(':')) throw new IllegalArgumentException();
                    object.fields.put(key, value(depth + 1));
                } while (take(','));
                if (!take('}')) throw new IllegalArgumentException();
            }
            object.end = at;
            return object;
        }
        if (take('[')) {
            List<Object> items = new ArrayList<>();
            if (take(']')) return items;
            do { items.add(value(depth + 1)); } while (take(','));
            if (!take(']')) throw new IllegalArgumentException();
            return items;
        }
        if (peek() == '"') return string();
        if (source.startsWith("null", at)) { at += 4; return null; }
        if (source.startsWith("true", at)) { at += 4; return Boolean.TRUE; }
        if (source.startsWith("false", at)) { at += 5; return Boolean.FALSE; }
        if (!number.region(at, source.length()).lookingAt() || number.end() - at > 128) throw new IllegalArgumentException();
        at = number.end();
        String token = number.group();
        if (token.indexOf('.') < 0 && token.indexOf('e') < 0 && token.indexOf('E') < 0) return Long.valueOf(token);
        double n = Double.parseDouble(token);
        if (!Double.isFinite(n)) throw new IllegalArgumentException();
        return n;
    }

    private String string() {
        if (!take('"')) throw new IllegalArgumentException();
        int start = at;
        StringBuilder decoded = null;
        boolean high = false;
        while (at < source.length()) {
            char c = source.charAt(at++);
            if (c == '"' && !high) return decoded == null ? source.substring(start, at - 1) : decoded.toString();
            if (c < 32) throw new IllegalArgumentException();
            if (c == '\\') {
                if (at >= source.length()) throw new IllegalArgumentException();
                if (decoded == null) decoded = new StringBuilder().append(source, start, at - 1);
                char escape = source.charAt(at++);
                if (escape == 'u') {
                    if (at + 4 > source.length()) throw new IllegalArgumentException();
                    c = 0;
                    for (int i = 0; i < 4; i++) {
                        char digit = source.charAt(at++);
                        int hex = Character.digit(digit, 16);
                        if (digit > 127 || hex < 0) throw new IllegalArgumentException();
                        c = (char) (c * 16 + hex);
                    }
                } else {
                    int index = "\"\\/bfnrt".indexOf(escape);
                    if (index < 0) throw new IllegalArgumentException();
                    c = "\"\\/\b\f\n\r\t".charAt(index);
                }
            }
            if (high != Character.isLowSurrogate(c)) throw new IllegalArgumentException();
            high = Character.isHighSurrogate(c);
            if (decoded != null) decoded.append(c);
        }
        throw new IllegalArgumentException();
    }

    static String quote(String text) {
        StringBuilder out = new StringBuilder(text.length() + 2).append('"');
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c == '"' || c == '\\') out.append('\\').append(c);
            else if (c == '\n') out.append("\\n");
            else if (c == '\r') out.append("\\r");
            else if (c == '\t') out.append("\\t");
            else if (c < 32) out.append("\\u00").append(Character.forDigit(c >> 4, 16)).append(Character.forDigit(c & 15, 16));
            else out.append(c);
        }
        return out.append('"').toString();
    }
}
