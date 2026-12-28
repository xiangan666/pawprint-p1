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
    private static final String OLD = "[{\"name\":\"v1.9.11\"}]";
    private static Reply[] replies;
    private static int requests;

    private static void check(boolean ok) {
        if (!ok) throw new AssertionError();
    }

    private static final class Reply extends HttpsURLConnection {
        final String link;
        final byte[] data;
        boolean disconnected;

        Reply(String body) { this(200, body, null); }
        Reply(int status, String body, String link) {
            super(null);
            responseCode = status;
            this.link = link;
            data = body.getBytes(StandardCharsets.UTF_8);
        }

        @Override public int getResponseCode() {
            check(!getUseCaches() && !getInstanceFollowRedirects());
            check(getConnectTimeout() > 0 && getReadTimeout() > 0);
            check(!getDoOutput() && getRequestMethod().equals("GET"));
            check(getRequestProperty("User-Agent").equals("PawPrint-P1"));
            check(getRequestProperties().size() == 2 && getRequestProperty("Accept").contains("json"));
            return responseCode;
        }
        @Override public InputStream getInputStream() {
            check(responseCode == 200);
            return new ByteArrayInputStream(data);
        }
        @Override public String getHeaderField(String key) { return "Link".equalsIgnoreCase(key) ? link : null; }
        @Override public void disconnect() { disconnected = true; }
        @Override public void connect() {}
        @Override public boolean usingProxy() { return false; }
        @Override public String getCipherSuite() { throw new AssertionError(); }
        @Override public Certificate[] getLocalCertificates() { throw new AssertionError(); }
        @Override public Certificate[] getServerCertificates() { throw new AssertionError(); }
    }

    private static void expect(String result, Reply... pages) throws IOException {
        requests = 0;
        replies = pages;
        try {
            String tag = TagUpdates.latest();
            check(result != null && result.equals(tag));
        } catch (IOException failure) {
            if (result != null) throw failure;
        }
        check(requests == pages.length);
        for (Reply page : pages) check(page.disconnected);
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

        URL.setURLStreamHandlerFactory(protocol -> "https".equals(protocol) ? new URLStreamHandler() {
            @Override protected Reply openConnection(URL url) {
                check(url.toString().equals("https://api.github.com/repos/xiangan666/pawprint-p1/tags?per_page=100&page=" + (requests+1)));
                return replies[requests++];
            }
        } : null);
        expect("", new Reply(" [] \n"));
        expect("", new Reply("[{\"name\":\"v7.0.0-rc.1\"},{\"name\":\"dev\"}]"));
        expect("V1.10.0", new Reply(200, OLD, NEXT), new Reply(200,
                "[ {\"commit\":{\"name\":\"v8.1.0\"}, \"name\":\"V1.10.0\",\"extra\":[null, true, false, -1.5e3]},"
                + "{\"name\":\"1.10.0\"},{\"name\":\"1.2.3\"},{\"name\":\"v3.0.0-beta\"} ]", "<unused>; rel=\"prev\""));
        expect("v2.1.0", new Reply("[{\"name\":\"\\u00762.1.0\",\"note\":\"\\\"name\\\":\\\"v7.0.0\\\"\"}]"));
        String full = "[" + String.join(",", Collections.nCopies(100, "{\"name\":\"v2.1.0\"}")) + "]";
        expect("v2.1.0", new Reply(full), new Reply(OLD));
        expect("v2.1.0", new Reply(200, full, "<unused>; rel=\"prev\""));
        for (int status : new int[]{204, 301, 403, 404, 429, 503})
            expect(null, new Reply(200, OLD, NEXT), new Reply(status, OLD, null));
        for (String bad : new String[]{"", "{}", "[null]", "[{}]", "[{\"name\":null}]", "[{\"name\":\"v2.1.0\"}",
                OLD + " trailing", "[{\"name\":\"1.2.3\",\"name\":\"9.9.9\"}]", "[{\"name\":\"\\x00\"}]",
                "[{\"name\":\"1.2.3\",\"deep\":[[[[[[[[[[[[[[[[[[]]]]]]]]]]]]]]]]]]}]"})
            expect(null, new Reply(bad));
        Reply malformed = new Reply(OLD);
        malformed.data[OLD.indexOf('v')] = (byte) 0xff;
        expect(null, malformed);
        expect(null, new Reply("[]" + new String(new char[256*1024]).replace('\0',' ')));
        Reply[] pages = new Reply[5];
        for (int i=0; i<pages.length; i++) pages[i] = new Reply(200, OLD, NEXT);
        expect(null, pages);
        Thread.currentThread().interrupt();
        try { expect(null); } finally { Thread.interrupted(); }
        System.out.println("GitHub tag updates: stable versions, ordering, fixed HTTPS, pagination and errors: OK");
    }
}
