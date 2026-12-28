package net.pawprint.p1;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.net.URLStreamHandler;
import java.nio.charset.StandardCharsets;
import java.security.cert.Certificate;
import java.util.Collections;
import javax.net.ssl.HttpsURLConnection;

/** Standalone JVM: replace HTTPS with scripted responses. No network, Android or JSON jar. */
public final class TagUpdatesTest {
    private static final String NEXT = "<https://example.invalid/untrusted>; rel=\"next\", <other>; rel=\"last\"";
    private static final String PAGES = "https://api.github.com/repos/xiangan666/pawprint-p1/releases?per_page=100&page=";
    private static final String OLD = "[" + release("v1.9.11", "[]") + "]";
    static final String TAG = "v1.10.0";
    static final String NAME = "PawPrint-P1-v1.10.0.apk";
    static final String APK = "https://github.com/xiangan666/pawprint-p1/releases/download/" + TAG + "/" + NAME;
    static final String SHA = "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    static final String GOOD = asset(NAME, APK, "3", SHA);
    private static Reply[] replies;
    private static int requests;
    private static boolean installed;

    static void check(boolean ok) {
        if (!ok) throw new AssertionError();
    }

    static String release(String tag, String assets) {
        return "{\"tag_name\":\"" + tag + "\",\"draft\":false,\"prerelease\":false,\"name\":null,\"body\":null,"
                + "\"published_at\":\"2026-01-01T00:00:00Z\",\"html_url\":\"https://example.invalid/\",\"assets\":" + assets + "}";
    }

    static String asset(String name, String url, String size, String hash) {
        return "{\"name\":\"" + name + "\",\"browser_download_url\":\"" + url + "\",\"size\":" + size
                + ",\"digest\":" + (hash == null ? "null" : "\"" + hash + "\"") + "}";
    }

    static class Reply extends HttpsURLConnection {
        final String expectedUrl, link;
        final byte[] data;
        String length;
        boolean disconnected, opened;

        Reply(String body) { this(200, body, null); }
        Reply(int status, String body, String link) {
            this(null, status, body.getBytes(StandardCharsets.UTF_8), link);
        }
        Reply(String expectedUrl, int status, byte[] data, String link) {
            super(null);
            this.expectedUrl = expectedUrl;
            responseCode = status;
            this.link = link;
            this.data = data;
        }

        @Override public int getResponseCode() {
            check(!getUseCaches() && !getInstanceFollowRedirects());
            check(getConnectTimeout() > 0 && getReadTimeout() > 0);
            check(!getDoOutput() && getRequestMethod().equals("GET"));
            check(getRequestProperty("User-Agent").equals("PawPrint-P1"));
            check(getRequestProperties().size() == 2);
            if (expectedUrl == null) check(getRequestProperty("Accept").contains("json"));
            else check("identity".equals(getRequestProperty("Accept-Encoding")));
            return responseCode;
        }
        @Override public InputStream getInputStream() throws IOException {
            check(responseCode == 200);
            opened = true;
            return new ByteArrayInputStream(data);
        }
        @Override public String getHeaderField(String key) {
            if ("Content-Length".equalsIgnoreCase(key)) return length;
            return (expectedUrl == null ? "Link" : "Location").equalsIgnoreCase(key) ? link : null;
        }
        @Override public void disconnect() { disconnected = true; }
        @Override public void connect() {}
        @Override public boolean usingProxy() { return false; }
        @Override public String getCipherSuite() { throw new AssertionError(); }
        @Override public Certificate[] getLocalCertificates() { throw new AssertionError(); }
        @Override public Certificate[] getServerCertificates() { throw new AssertionError(); }
    }

    static void script(Reply... pages) {
        if (!installed) {
            URL.setURLStreamHandlerFactory(protocol -> new URLStreamHandler() {
                @Override protected Reply openConnection(URL url) {
                    check("https".equals(protocol) && requests < replies.length);
                    Reply reply = replies[requests++];
                    check(url.toString().equals(reply.expectedUrl == null ? PAGES + requests : reply.expectedUrl));
                    return reply;
                }
            });
            installed = true;
        }
        requests = 0;
        replies = pages;
    }

    static void done() {
        check(requests == replies.length);
        for (Reply page : replies) check(page.disconnected);
    }

    static TagUpdates.Release expect(String result, Reply... pages) throws IOException {
        script(pages);
        TagUpdates.Release release = null;
        try {
            release = TagUpdates.latestRelease();
            String tag = release == null ? "" : release.tag;
            check(result != null && result.equals(tag));
            if (release != null) check(release.htmlUrl.equals(TagUpdates.REPO + "/releases/tag/" + tag));
        } catch (IOException failure) {
            if (result != null) throw failure;
        }
        done();
        return release;
    }

    public static void main(String[] args) throws Exception {
        check(TagUpdates.REPO.equals("https://github.com/xiangan666/pawprint-p1"));
        check(TagUpdates.valid("V0.0.0") && TagUpdates.valid("1.2.3") && TagUpdates.valid("v2.10.30"));
        check(TagUpdates.compare("v1.10.0", "V1.9.99") > 0);
        check(TagUpdates.compare("1.10.9", "1.10.10") < 0);
        check(TagUpdates.compare("2.0.0", "v1.999.999") > 0);
        check(TagUpdates.compare("V2.10.10", "2.10.10") == 0);
        check(TagUpdates.compare("1.0.100000000000000000000", "1.0.99999999999999999999") > 0);
        for (String invalid : new String[]{null, "", "1.0", "1.2.3.4", "vv1.2.3", "1.2.3+build", "1.2.3-rc.1",
                "01.2.3", "v1.00.0", "1.2.03", "1.-2.3", "1x2x3", "１.2.3", " 1.2.3", "1.2.3\n", "v1.2.3/path"}) {
            check(!TagUpdates.valid(invalid));
            try { TagUpdates.compare(invalid, "1.0.0"); throw new AssertionError(); }
            catch (IllegalArgumentException expected) { /* Invalid is not version zero. */ }
        }

        expect("", new Reply(" [] \n"));
        String draft = release("v9.0.0", "[]").replaceFirst("false", "true");
        String pre = release("v10.0.0", "[]").replace("prerelease\":false", "prerelease\":true");
        expect("", new Reply("[" + draft + "," + pre + "," + release("V7.0.0", "[]") + "," + release("7.0.0", "[]")
                + "," + release("v7.0.0-rc.1", "[]") + "," + release("v01.0.0", "[]") + "]"));
        String full = "[" + String.join(",", Collections.nCopies(100, pre)) + "]";
        expect("v1.9.11", new Reply(full), new Reply(OLD));
        expect("", new Reply(200, full, "<unused>; rel=\"prev\""));
        expect(null, new Reply("[" + pre + "," + full.substring(1)));
        String page = "[" + draft + "," + release(TAG, "[" + GOOD + "]") + "," + release("v1.2.12", "[]") + "]";
        TagUpdates.Release selected = expect(TAG, new Reply(200, OLD, NEXT), new Reply(page));
        check(selected.name.isEmpty() && selected.body.isEmpty() && selected.publishedAt.equals("2026-01-01T00:00:00Z"));
        check(selected.hasAsset() && selected.assetUrl.equals(APK) && selected.assetSize == 3 && selected.digest.equals(SHA));
        String newer = release("\\u00762.1.0", "null").replace("\"name\":null", "\"name\":\"新版\"")
                .replace("\"body\":null", "\"body\":\"\\uD83D\\uDC3E\\n\\\"tag_name\\\"\",\"extra\":[true, null, -1.5e3, {\"tag_name\":\"v8.0.0\"}]");
        selected = expect("v2.1.0", new Reply(200, page, NEXT), new Reply("[" + newer + "]"));
        check(!selected.hasAsset() && selected.name.equals("新版") && selected.body.equals("\uD83D\uDC3E\n\"tag_name\""));
        for (String bad : new String[]{"", "null", GOOD + "," + GOOD, GOOD.replace(NAME, "other.apk"),
                GOOD.replace(APK, APK + "?x"), GOOD.replace(APK, APK.replace("github.com", "github.com.evil")),
                GOOD.replace(APK, APK.replace("https:", "http:")), GOOD.replace(APK, APK.replace(TAG, "v1.1.0")),
                GOOD.replace(SHA, ""), GOOD.replace(SHA, SHA + "0"), GOOD.replace("sha256:", "md5:"),
                GOOD.replace("\"" + SHA + "\"", "false"), GOOD.replace("\"" + SHA + "\"", "null"),
                GOOD.replace(",\"digest\":\"" + SHA + "\"", ""), GOOD.replace("{", "{\"state\":\"starter\","),
                GOOD.replace("size\":3", "size\":0"), GOOD.replace("size\":3", "size\":-1"),
                GOOD.replace("size\":3", "size\":67108865"), GOOD.replace("size\":3", "size\":3.9"),
                GOOD.replace("size\":3", "size\":3e0"), GOOD.replace("size\":3", "size\":\"3\""),
                GOOD.replace("size\":3", "size\":9223372036854775808")}) {
            selected = expect(TAG, new Reply(page.replace(GOOD, bad)));
            check(!selected.hasAsset() && selected.assetUrl.isEmpty() && selected.digest.isEmpty());
        }
        for (String size : new String[]{"1", "67108864"})
            check(expect(TAG, new Reply(page.replace("size\":3", "size\":" + size))).hasAsset());
        for (int status : new int[]{204, 301, 403, 404, 429, 503})
            expect(null, new Reply(200, OLD, NEXT), new Reply(status, OLD, null));
        for (String bad : new String[]{"", "{}", "[null]", "[{}]", "[{\"name\":null}]", "[{\"name\":\"v2.1.0\"}",
                OLD + " trailing", OLD.replace("null", "00"), OLD.replace("null", "１"), OLD.replace("false", "\"false\""),
                OLD.replace("null", "\"\\x00\""), OLD.replace("null", "\"\\uD800\""), OLD.replace("null", "\"\\uDC00\""),
                OLD.replace("null", "\"\\u００００\""), OLD.replace("null", "\"\n\""), OLD.replace("v1.9.11", "v1.9.11\",\"tag_name\":\"v2.1.1"),
                OLD.replace("null", "[[[[[[[[[[[[[[[[[[[[[]]]]]]]]]]]]]]]]]]]]]"), OLD.replace("[]", "[true,]")})
            expect(null, new Reply(bad));
        Reply malformed = new Reply(OLD);
        malformed.data[OLD.indexOf('v')] = (byte) 0xff;
        expect(null, malformed);
        expect(null, new Reply("[]" + new String(new char[512*1024]).replace('\0',' ')));
        Reply[] pages = new Reply[5];
        for (int i=0; i<pages.length; i++) pages[i] = new Reply(200, OLD, NEXT);
        expect(null, pages);
        Thread.currentThread().interrupt();
        try { expect(null); } finally { Thread.interrupted(); }
        System.out.println("GitHub Releases: stable versions, fixed HTTPS, raw pagination, strict JSON and APK eligibility: OK");
    }
}
