package net.pawprint.p1;

import static net.pawprint.p1.TagUpdatesTest.*;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.function.BooleanSupplier;

/** Offline download tests. HTTPS is replaced before the first request. */
public final class UpdateDownloadTest {
    private static final String CDN = "https://release-assets.githubusercontent.com/github-production-release-asset/123/a1-b2?sig=private";
    private static final String SUM = APK + ".sha256";
    private static final String RECORD = SHA.substring(7) + "  " + NAME + "\n";
    private static final String UNSIGNED = asset(NAME, APK, "3", null);
    private static final byte[] ABC = "abc".getBytes(StandardCharsets.US_ASCII);
    private static File dir;

    private static Reply page(String assets) { return new Reply("[" + release(TAG, "[" + assets + "]") + "]"); }

    private static String sidecar(String record, String hash) {
        return asset(NAME + ".sha256", SUM, Integer.toString(record.length()), hash);
    }

    private static Reply file(String url, String data) {
        return new Reply(url, 200, data.getBytes(StandardCharsets.US_ASCII), null);
    }

    private static Reply redirect(String from, String to) { return new Reply(from, 302, null, to); }

    private static Reply chunks(String url) {
        return new Reply(url, 200, ABC, null) {
            @Override public InputStream getInputStream() {
                return new ByteArrayInputStream(ABC) {
                    @Override public int read(byte[] buf, int pos, int len) {
                        return super.read(buf, pos, Math.min(1, len));
                    }
                };
            }
        };
    }

    private static TagUpdates.Release sidecars() throws IOException {
        String sum = sidecar(RECORD, null);
        String assets = UNSIGNED + "," + sum;
        TagUpdates.Release r = expect(TAG, page(assets), redirect(SUM, CDN), file(CDN, RECORD));
        check(r.hasAsset() && r.digest.equals(SHA) && r.assetUrl.equals(APK));
        check(expect(TAG, page(GOOD + "," + sum)).hasAsset());
        check(!expect(TAG, page(GOOD.replace(SHA, "invalid") + "," + sum)).hasAsset());
        check(!expect(TAG, page(assets + "," + sum)).hasAsset());
        check(!expect(TAG, page(assets.replace(SUM, "https://other.invalid/file"))).hasAsset());
        check(!expect(TAG, page(assets.replace(NAME + ".sha256", NAME + ".txt"))).hasAsset());
        check(!expect(TAG, page(UNSIGNED + "," + asset(NAME + ".sha256", SUM, "513", null))).hasAsset());
        check(!expect(TAG, page(assets), redirect(SUM, "https://example.invalid/")).hasAsset());
        check(!expect(TAG, page(assets), new Reply(SUM, 404, null, null)).hasAsset());
        check(!expect(TAG, page(assets), file(SUM, RECORD + "extra")).hasAsset());
        check(!expect(TAG, page(UNSIGNED + "," + sidecar(RECORD, SHA)), file(SUM, RECORD)).hasAsset());
        for (String bad : new String[]{RECORD.replace(NAME, "other.apk"), RECORD + RECORD,
                RECORD.replace("  ", " "), "z" + RECORD.substring(1), SHA.substring(7)}) {
            check(!expect(TAG, page(UNSIGNED + "," + sidecar(bad, null)), file(SUM, bad)).hasAsset());
        }
        return r;
    }

    private static void fail(TagUpdates.Release r, BooleanSupplier cancelled, Reply... replies) throws IOException {
        script(replies);
        List<Integer> progress = new ArrayList<>();
        try {
            UpdateDownload.fetch(r, dir, cancelled, progress::add);
            throw new AssertionError("Download should have failed");
        } catch (UpdateDownload.Failure expected) {
            check(!expected.getMessage().contains("private") && !expected.getMessage().contains("https"));
        }
        check(!progress.contains(100) && dir.list().length == 0);
        done();
    }

    private static void downloads(TagUpdates.Release r) throws IOException {
        List<Integer> progress = new ArrayList<>();
        script(redirect(APK, CDN), chunks(CDN), file(APK, "abc"));
        File first = UpdateDownload.fetch(r, dir, () -> false, progress::add);
        check(first.getParentFile().equals(dir) && first.getName().endsWith(".apk"));
        check(Arrays.equals(ABC, Files.readAllBytes(first.toPath())));
        check(Files.getPosixFilePermissions(first.toPath()).equals(PosixFilePermissions.fromString("rw-------")));
        check(progress.equals(Arrays.asList(0, 33, 66, 100)));
        File second = UpdateDownload.fetch(r, dir, () -> false, n -> {});
        check(!first.equals(second) && first.isFile() && second.isFile());
        Files.delete(first.toPath());
        Files.delete(second.toPath());
        done();

        fail(null, () -> false);
        fail(expect(TAG, page(UNSIGNED)), () -> false);
        fail(r, () -> true);
        Thread.currentThread().interrupt();
        try { fail(r, () -> false); } finally { Thread.interrupted(); }
        for (String bad : new String[]{"", "ab", "abd", "abcd"}) fail(r, () -> false, file(APK, bad));
        Reply mismatch = file(APK, "abc");
        mismatch.length = "4";
        fail(r, () -> false, mismatch);
        check(!mismatch.opened);
        for (int status : new int[]{204, 206, 304, 404, 500}) fail(r, () -> false, new Reply(APK, status, null, null));
        for (String bad : new String[]{null, "/relative", APK, "https://github.com/other/repo", "https://example.invalid/",
                CDN.replace("https:", "http:"), CDN.replace(".com/", ".com.evil/"), CDN.replace(".com/", ".com:443/"),
                CDN.replace("https://", "https://bad@"), CDN.replace(".com/", ".com@foo/"), CDN + "#fragment",
                CDN.replace("release-assets", "raw"), CDN.replace("123/", "../"), CDN.replace("123/", "%2f/"),
                CDN.replace("a1-b2", "a b"), CDN.replace("github-production-release-asset", "other")})
            fail(r, () -> false, redirect(APK, bad));
        fail(r, () -> false, redirect(APK, CDN), redirect(CDN, CDN), redirect(CDN, CDN), redirect(CDN, CDN));

        script(chunks(APK));
        progress.clear();
        try {
            UpdateDownload.fetch(r, dir, () -> progress.contains(33), progress::add);
            throw new AssertionError();
        } catch (UpdateDownload.Failure expected) {
            check(progress.equals(Arrays.asList(0, 33)) && dir.list().length == 0);
        }
        done();
        script(new Reply(APK, 200, ABC, null) {
            @Override public InputStream getInputStream() throws IOException { throw new IOException("transport"); }
        });
        try {
            UpdateDownload.fetch(r, dir, () -> false, n -> {});
            throw new AssertionError();
        } catch (IOException expected) {
            check(!(expected instanceof UpdateDownload.Failure) && dir.list().length == 0);
        }
        done();
    }

    public static void main(String[] args) throws IOException {
        dir = Files.createTempDirectory("pawprint-download-test").toFile();
        try {
            downloads(sidecars());
            downloads(expect(TAG, page(GOOD)));
        } finally {
            Files.delete(dir.toPath());
        }
        System.out.println("APK download: sidecar, CDN redirects, size, SHA-256, progress, cancellation and cleanup: OK");
    }
}
