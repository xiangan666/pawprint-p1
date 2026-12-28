package net.pawprint.p1;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.function.BooleanSupplier;
import java.util.function.IntConsumer;
import javax.net.ssl.HttpsURLConnection;

/** Only downloads assets from the configured repository. The caller owns a successful result. */
final class UpdateDownload {
    private static final int MAX_REDIRECTS = 3;
    private static final String HEX = "0123456789abcdef";

    private UpdateDownload() {}

    /** Only these fixed messages are suitable for display; network errors may include signed URLs. */
    static final class Failure extends IOException {
        private static final long serialVersionUID = 1L;
        Failure(String message) { super(message); }
    }

    static File fetch(TagUpdates.Release r, File directory, BooleanSupplier cancelled, IntConsumer percent)
            throws IOException {
        if (r == null || !r.hasAsset()) throw new Failure("此版本缺少可验证的安装包，请查看发布页");
        long deadline = System.nanoTime() + 180_000_000_000L;
        remainingMs(deadline, cancelled);
        if (directory == null || (!directory.isDirectory() && !directory.mkdirs() && !directory.isDirectory()))
            throw new Failure("无法创建更新缓存目录");
        Path file = Files.createTempFile(directory.toPath(), "pawprint-", ".apk");
        boolean complete = false;
        try {
            percent.accept(0);
            try (OutputStream out = Files.newOutputStream(file)) {
                transfer(r.assetUrl, r.assetSize, r.digest, out, deadline, cancelled, percent);
            }
            remainingMs(deadline, cancelled);
            percent.accept(100);
            remainingMs(deadline, cancelled);
            complete = true;
            return file.toFile();
        } finally {
            if (!complete) Files.deleteIfExists(file);
        }
    }

    /** Accept exactly one sha256sum record for this APK, as written by the build script. */
    static String checksum(String tag, long size, String digest, long deadline) throws IOException {
        if (!TagUpdates.releaseTag(tag) || size < 1 || size > TagUpdates.MAX_CHECKSUM)
            throw new Failure("校验文件信息无效");
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        transfer(TagUpdates.apkUrl(tag) + ".sha256", size, digest, out, deadline, () -> false, n -> {});
        String record = new String(out.toByteArray(), StandardCharsets.US_ASCII);
        if (record.endsWith("\r\n")) record = record.substring(0, record.length() - 2);
        else if (record.endsWith("\n")) record = record.substring(0, record.length() - 1);
        if (record.length() <= 64 || !record.substring(64).equals("  " + TagUpdates.apkName(tag))
                || !record.substring(0, 64).matches("[0-9a-fA-F]{64}"))
            throw new Failure("校验文件内容无效");
        return "sha256:" + record.substring(0, 64);
    }

    private static int remainingMs(long deadline, BooleanSupplier cancelled) throws Failure {
        if (Thread.currentThread().isInterrupted() || cancelled.getAsBoolean()) throw new Failure("下载已取消");
        long left = (deadline - System.nanoTime()) / 1_000_000;
        if (left <= 0) throw new Failure("下载超时，请稍后重试");
        return (int) left;
    }

    private static URL redirect(String location) throws IOException {
        if (location != null && location.length() <= 8192) {
            try {
                URI uri = new URI(location);
                String host = uri.getRawAuthority();
                if ("https".equals(uri.getScheme()) && uri.getRawFragment() == null
                        && ("release-assets.githubusercontent.com".equals(host) || "objects.githubusercontent.com".equals(host))
                        && uri.getRawPath().matches("/github-production-release-asset/[0-9]+/[A-Za-z0-9_-]+"))
                    return uri.toURL();
            } catch (URISyntaxException invalid) {
                // Do not expose the original Location or its query parameters.
            }
        }
        throw new Failure("下载地址不受信任，请查看发布页");
    }

    private static void transfer(String source, long expected, String digest, OutputStream out, long deadline,
                                 BooleanSupplier cancelled, IntConsumer percent) throws IOException {
        URL url = new URL(source);
        for (int hop = 0; ; hop++) {
            int remaining = remainingMs(deadline, cancelled);
            HttpsURLConnection c = (HttpsURLConnection) url.openConnection();
            try {
                c.setUseCaches(false);
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(Math.min(7000, remaining));
                c.setReadTimeout(Math.min(10000, remaining));
                c.setRequestProperty("User-Agent", "PawPrint-P1");
                c.setRequestProperty("Accept-Encoding", "identity");
                int status = c.getResponseCode();
                remainingMs(deadline, cancelled);
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    if (hop == MAX_REDIRECTS) throw new Failure("下载重定向次数过多");
                    url = redirect(c.getHeaderField("Location"));
                    continue;
                }
                if (status != 200) throw new Failure("下载失败，请稍后重试或查看发布页");
                String length = c.getHeaderField("Content-Length");
                if (length != null && !Long.toString(expected).equals(length)) throw new Failure("文件大小与发布信息不符");
                try (InputStream in = c.getInputStream()) {
                    MessageDigest sha256;
                    try { sha256 = MessageDigest.getInstance("SHA-256"); }
                    catch (NoSuchAlgorithmException unavailable) { throw new Failure("无法验证文件校验值"); }
                    byte[] buffer = new byte[(int) Math.min(32 * 1024, expected)];
                    long total = 0;
                    int last = 0;
                    while (true) {
                        remainingMs(deadline, cancelled);
                        int n = in.read(buffer, 0, (int) Math.min(buffer.length, expected - total + 1));
                        remainingMs(deadline, cancelled);
                        if (n == -1) break;
                        if (n <= 0 || total + n > expected) throw new Failure("文件大小与发布信息不符");
                        out.write(buffer, 0, n);
                        sha256.update(buffer, 0, n);
                        total += n;
                        int progress = (int) (total * 100 / expected);
                        if (progress > last && progress < 100) percent.accept(last = progress);
                    }
                    if (total != expected) throw new Failure("文件下载不完整，请重试");
                    if (digest != null && !digest.equalsIgnoreCase(hexDigest(sha256.digest())))
                        throw new Failure("文件 SHA-256 校验失败，请重新下载");
                }
                return;
            } finally {
                c.disconnect();
            }
        }
    }

    private static String hexDigest(byte[] hash) {
        StringBuilder text = new StringBuilder("sha256:");
        for (byte b : hash) text.append(HEX.charAt((b & 255) >>> 4)).append(HEX.charAt(b & 15));
        return text.toString();
    }
}
