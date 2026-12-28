package net.pawprint.p1;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;

/** Read-only GitHub tag check. Call latest() off the main thread. */
final class TagUpdates {
    static final String REPO = "https://github.com/xiangan666/pawprint-p1";
    private static final String TAGS = "https://api.github.com/repos/xiangan666/pawprint-p1/tags";
    private static final int PER_PAGE = 100, MAX_PAGES = 5, MAX_BYTES = 256 * 1024;
    private static final Pattern NEXT = Pattern.compile("(?i);\\s*rel\\s*=\\s*(?:\"next\"|next)\\s*(?:[,;]|$)");
    private static final String PART = "(0|[1-9][0-9]*)";
    private static final Pattern VERSION = Pattern.compile("[vV]?" + PART + "\\." + PART + "\\." + PART);

    private TagUpdates() {}

    static boolean valid(String tag) {
        return tag != null && VERSION.matcher(tag).matches();
    }

    static int compare(String a, String b) {
        Matcher left = VERSION.matcher(a == null ? "" : a), right = VERSION.matcher(b == null ? "" : b);
        if (!left.matches() || !right.matches()) throw new IllegalArgumentException("无效的稳定版本号");
        // No leading zeroes: length then digits gives numeric order without integer overflow.
        for (int i=1; i<=3; i++) {
            String x = left.group(i), y = right.group(i);
            if (x.length() != y.length()) return Integer.compare(x.length(), y.length());
            if (!x.equals(y)) return Integer.signum(x.compareTo(y));
        }
        return 0;
    }

    static String latest() throws IOException {
        String best = "";
        long start = System.nanoTime();
        for (int page=1; page<=MAX_PAGES; page++) {
            int remaining = remainingMs(start);
            HttpsURLConnection connection = null;
            try {
                // Link is only a continuation hint. Never open a URL from a response.
                URL url = new URL(TAGS + "?per_page=" + PER_PAGE + "&page=" + page);
                connection = (HttpsURLConnection) url.openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setUseCaches(false);
                connection.setConnectTimeout(Math.min(5000, remaining));
                connection.setReadTimeout(Math.min(7000, remaining));
                connection.setRequestMethod("GET");
                connection.setRequestProperty("Accept", "application/vnd.github+json");
                connection.setRequestProperty("User-Agent", "PawPrint-P1");
                int status = connection.getResponseCode();
                if (status != 200) throw new IOException("GitHub HTTP " + status);
                String link = connection.getHeaderField("Link");
                Page tags;
                try (InputStream input = connection.getInputStream()) {
                    tags = new Page(read(input, start));
                }
                best = tags.highest(best);
                remainingMs(start);
                boolean more = link == null ? tags.count == PER_PAGE : NEXT.matcher(link).find();
                if (!more) return best;
            } catch (SecurityException blocked) {
                throw new IOException("网络访问受限", blocked);
            } finally {
                if (connection != null) connection.disconnect();
            }
        }
        // A partial scan must not be presented as proof that the installed version is current.
        throw new IOException("GitHub 标签页数超出上限");
    }

    private static int remainingMs(long start) throws IOException {
        long left = 20000 - (System.nanoTime() - start) / 1000000;
        if (left <= 0 || Thread.currentThread().isInterrupted()) throw new IOException("检查更新已中止或超时");
        return (int) left;
    }

    private static String read(InputStream input, long start) throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int n;
        while ((n = input.read(buffer)) != -1) {
            remainingMs(start);
            if (body.size() + n > MAX_BYTES) throw new IOException("GitHub 标签响应过大");
            body.write(buffer, 0, n);
        }
        return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(body.toByteArray())).toString();
    }

    /** Only direct name fields in the top-level array are tags. Validate and skip other JSON. */
    private static final class Page {
        private static final Pattern LITERAL = Pattern.compile(
                "true|false|null|-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?");
        private final String json;
        private final Matcher literal;
        private int at, count;

        Page(String json) {
            this.json = json;
            literal = LITERAL.matcher(json);
        }

        private IOException invalid() { return new IOException("GitHub 标签响应格式不正确"); }

        private int peek() {
            while (at < json.length() && " \t\n\r".indexOf(json.charAt(at)) >= 0) at++;
            return at == json.length() ? -1 : json.charAt(at);
        }

        private boolean take(char c) {
            if (peek() != c) return false;
            at++;
            return true;
        }

        private void expect(char c) throws IOException {
            if (!take(c)) throw invalid();
        }

        String highest(String best) throws IOException {
            expect('[');
            if (!take(']')) {
                do {
                    expect('{');
                    String tag = object(0);
                    if (tag == null || ++count > PER_PAGE) throw invalid();
                    if (valid(tag) && (best.isEmpty() || compare(tag, best) > 0)) best = tag;
                } while (take(','));
                expect(']');
            }
            if (peek() != -1) throw invalid();
            return best;
        }

        private String object(int depth) throws IOException {
            if (take('}')) return null;
            String name = null;
            do {
                String key = string();
                expect(':');
                if (depth == 0 && key.equals("name")) {
                    if (name != null) throw invalid();
                    name = string();
                } else skip(depth + 1);
            } while (take(','));
            expect('}');
            return name;
        }

        private void skip(int depth) throws IOException {
            if (depth > 16) throw invalid();
            if (take('{')) object(depth);
            else if (take('[')) {
                if (take(']')) return;
                do { skip(depth + 1); } while (take(','));
                expect(']');
            } else if (peek() == '"') string();
            else {
                if (!literal.region(at, json.length()).lookingAt()) throw invalid();
                at = literal.end();
            }
        }

        private String string() throws IOException {
            expect('"');
            StringBuilder value = new StringBuilder();
            while (at < json.length()) {
                char c = json.charAt(at++);
                if (c == '"') return value.toString();
                if (c < 32) throw invalid();
                if (c == '\\') {
                    if (at == json.length()) throw invalid();
                    char escape = json.charAt(at++);
                    if (escape == 'u') {
                        if (at + 4 > json.length()) throw invalid();
                        c = 0;
                        for (int i=0; i<4; i++) {
                            char digit = json.charAt(at++);
                            int hex = Character.digit(digit, 16);
                            if (digit > 127 || hex < 0) throw invalid();
                            c = (char) (c * 16 + hex);
                        }
                    } else {
                        int i = "\"\\/bfnrt".indexOf(escape);
                        if (i < 0) throw invalid();
                        c = "\"\\/\b\f\n\r\t".charAt(i);
                    }
                }
                value.append(c);
            }
            throw invalid();
        }
    }
}
