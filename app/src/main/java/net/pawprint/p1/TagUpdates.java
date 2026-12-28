package net.pawprint.p1;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;

/** Read-only GitHub Releases check. Call latestRelease off the main thread. */
final class TagUpdates {
    static final String REPO = "https://github.com/xiangan666/pawprint-p1";
    private static final String RELEASES = "https://api.github.com/repos/xiangan666/pawprint-p1/releases";
    private static final int PER_PAGE = 100, MAX_PAGES = 5, MAX_BYTES = 512 * 1024;
    private static final Pattern NEXT = Pattern.compile("(?i);\\s*rel\\s*=\\s*(?:\"next\"|next)\\s*(?:[,;]|$)");
    private static final String PART = "(0|[1-9][0-9]*)";
    private static final Pattern VERSION = Pattern.compile("[vV]?" + PART + "\\." + PART + "\\." + PART);
    private static final Pattern SHA256 = Pattern.compile("sha256:[0-9a-fA-F]{64}");
    private static final long MAX_ASSET = 64L * 1024 * 1024;
    static final int MAX_CHECKSUM = 512;

    private TagUpdates() {}

    static boolean valid(String tag) {
        return tag != null && VERSION.matcher(tag).matches();
    }

    static int compare(String a, String b) {
        Matcher left = VERSION.matcher(a == null ? "" : a), right = VERSION.matcher(b == null ? "" : b);
        if (!left.matches() || !right.matches()) throw new IllegalArgumentException("无效的稳定版本号");
        for (int i = 1; i <= 3; i++) {
            String x = left.group(i), y = right.group(i);
            if (x.length() != y.length()) return Integer.compare(x.length(), y.length());
            if (!x.equals(y)) return Integer.signum(x.compareTo(y));
        }
        return 0;
    }

    static Release latestRelease() throws IOException {
        Map<?, ?> best = null;
        long deadline = System.nanoTime() + 20_000_000_000L;
        for (int page = 1; page <= MAX_PAGES; page++) {
            int remaining = remainingMs(deadline);
            URL url = new URL(RELEASES + "?per_page=" + PER_PAGE + "&page=" + page);
            HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
            boolean more;
            try {
                connection.setInstanceFollowRedirects(false);
                connection.setUseCaches(false);
                connection.setConnectTimeout(Math.min(5000, remaining));
                connection.setReadTimeout(Math.min(7000, remaining));
                connection.setRequestProperty("User-Agent", "PawPrint-P1");
                connection.setRequestProperty("Accept", "application/vnd.github+json");
                int status = connection.getResponseCode();
                if (status != 200) throw new IOException("GitHub HTTP " + status);
                String link = connection.getHeaderField("Link");
                List<?> items = new Json(read(connection.getInputStream(), deadline)).page();
                // Never follow URLs from Link. A full page can contain only drafts or prereleases.
                more = link == null ? items.size() == PER_PAGE : NEXT.matcher(link).find();
                for (Object item : items) {
                    if (!(item instanceof Map)) throw invalid();
                    Map<?, ?> entry = (Map<?, ?>) item;
                    Object tag = entry.get("tag_name"), draft = entry.get("draft"), pre = entry.get("prerelease");
                    if (!(tag instanceof String) || !(draft instanceof Boolean) || !(pre instanceof Boolean))
                        throw invalid();
                    if ((Boolean) draft || (Boolean) pre || !releaseTag((String) tag)) continue;
                    if (best == null || compare((String) tag, (String) best.get("tag_name")) > 0) best = entry;
                }
            } finally {
                connection.disconnect();
            }
            remainingMs(deadline);
            if (!more) return best == null ? null : new Release(best, deadline);
        }
        throw new IOException("GitHub Release 页数超出上限");
    }

    private static int remainingMs(long deadline) throws IOException {
        long left = (deadline - System.nanoTime()) / 1_000_000;
        if (left <= 0 || Thread.currentThread().isInterrupted()) throw new IOException("检查更新已中止或超时");
        return (int) left;
    }

    private static String read(InputStream input, long deadline) throws IOException {
        try (InputStream in = input) {
            ByteArrayOutputStream body = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            while (true) {
                remainingMs(deadline);
                int n = in.read(buffer);
                if (n == -1) break;
                if (n == 0 || body.size() + n > MAX_BYTES) throw invalid();
                body.write(buffer, 0, n);
            }
            return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(body.toByteArray())).toString();
        }
    }

    static boolean releaseTag(String tag) {
        return valid(tag) && tag.startsWith("v");
    }

    static String apkName(String tag) { return "PawPrint-P1-" + tag + ".apk"; }
    static String apkUrl(String tag) { return REPO + "/releases/download/" + tag + "/" + apkName(tag); }

    private static String text(Map<?, ?> entry, String key) throws IOException {
        Object value = entry.get(key);
        if (value == null) return "";
        if (!(value instanceof String)) throw invalid();
        return (String) value;
    }

    static final class Release {
        final String tag, name, body, publishedAt, htmlUrl, assetUrl, digest;
        final long assetSize;

        private Release(Map<?, ?> entry, long deadline) throws IOException {
            tag = (String) entry.get("tag_name");
            name = text(entry, "name");
            body = text(entry, "body");
            publishedAt = text(entry, "published_at");
            htmlUrl = REPO + "/releases/tag/" + tag;
            Object assets = entry.get("assets");
            Map<?, ?> apk = asset(assets, apkName(tag), apkUrl(tag), MAX_ASSET);
            String hash = apk == null ? null : (String) apk.get("digest");
            // Resolve the optional sidecar only for the selected release, never for an invalid digest.
            if (apk != null && hash == null) {
                Map<?, ?> sum = asset(assets, apkName(tag) + ".sha256", apkUrl(tag) + ".sha256", MAX_CHECKSUM);
                if (sum != null) {
                    try {
                        hash = UpdateDownload.checksum(tag, (Long) sum.get("size"), (String) sum.get("digest"), deadline);
                    } catch (IOException | SecurityException unavailable) {
                        // The release is still useful in the browser, but the APK is not eligible.
                    }
                }
            }
            assetUrl = hash == null ? "" : apkUrl(tag);
            assetSize = hash == null ? -1 : (Long) apk.get("size");
            digest = hash == null ? "" : hash;
        }

        boolean hasAsset() {
            return releaseTag(tag) && assetSize >= 1 && assetSize <= MAX_ASSET
                    && apkUrl(tag).equals(assetUrl) && SHA256.matcher(digest).matches();
        }
    }

    private static Map<?, ?> asset(Object assets, String name, String url, long maxSize) {
        if (!(assets instanceof List)) return null;
        Map<?, ?> found = null;
        for (Object value : (List<?>) assets) {
            if (!(value instanceof Map)) return null;
            Map<?, ?> item = (Map<?, ?>) value;
            if (!name.equals(item.get("name"))) continue;
            Object size = item.get("size"), digest = item.get("digest");
            if (found != null || !url.equals(item.get("browser_download_url"))
                    || !(size instanceof Long) || (Long) size < 1 || (Long) size > maxSize
                    || (item.containsKey("state") && !"uploaded".equals(item.get("state")))
                    || (digest != null && (!(digest instanceof String) || !SHA256.matcher((String) digest).matches())))
                return null;
            found = item;
        }
        return found;
    }

    private static IOException invalid() { return new IOException("GitHub Release 响应格式不正确"); }

    /** Bounded JSON reader for the standalone JVM and Android builds. Only integer asset sizes are used. */
    private static final class Json {
        private static final Pattern NUMBER = Pattern.compile("-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?");
        private static final Object NON_LONG = new Object();
        private final String json;
        private final Matcher number;
        private int at, nodes;

        Json(String json) { this.json = json; number = NUMBER.matcher(json); }

        List<?> page() throws IOException {
            Object root = value(0);
            if (peek() != -1 || !(root instanceof List)) throw invalid();
            return (List<?>) root;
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

        private Object value(int depth) throws IOException {
            if (depth > 20 || ++nodes > 50_000) throw invalid();
            if (take('{')) {
                Map<String, Object> object = new HashMap<>();
                if (take('}')) return object;
                do {
                    String key = string();
                    if (object.containsKey(key) || !take(':')) throw invalid();
                    object.put(key, value(depth + 1));
                } while (take(','));
                if (!take('}')) throw invalid();
                return object;
            }
            if (take('[')) {
                List<Object> list = new ArrayList<>();
                if (take(']')) return list;
                do {
                    if (depth == 0 && list.size() == PER_PAGE) throw invalid();
                    list.add(value(depth + 1));
                } while (take(','));
                if (!take(']')) throw invalid();
                return list;
            }
            if (peek() == '"') return string();
            if (json.startsWith("true", at)) { at += 4; return Boolean.TRUE; }
            if (json.startsWith("false", at)) { at += 5; return Boolean.FALSE; }
            if (json.startsWith("null", at)) { at += 4; return null; }
            if (!number.region(at, json.length()).lookingAt()) throw invalid();
            int start = at;
            at = number.end();
            if (at - start > 20) return NON_LONG;
            try { return Long.valueOf(json.substring(start, at)); }
            catch (NumberFormatException otherNumber) { return NON_LONG; }
        }

        private String string() throws IOException {
            if (!take('"')) throw invalid();
            StringBuilder out = new StringBuilder();
            boolean high = false;
            while (at < json.length()) {
                char c = json.charAt(at++);
                if (c == '"' && !high) return out.toString();
                if (c < 32) throw invalid();
                if (c == '\\') {
                    if (at == json.length()) throw invalid();
                    char escape = json.charAt(at++);
                    if (escape == 'u') {
                        if (at + 4 > json.length()) throw invalid();
                        c = 0;
                        for (int i = 0; i < 4; i++) {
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
                if (high != Character.isLowSurrogate(c)) throw invalid();
                high = Character.isHighSurrogate(c);
                out.append(c);
            }
            throw invalid();
        }
    }
}
