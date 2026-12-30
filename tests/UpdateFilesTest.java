package net.pawprint.p1;

import static net.pawprint.p1.TagUpdatesTest.*;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.Arrays;

/** Exercise the installer file lifecycle without an Android process or a live download. */
public final class UpdateFilesTest {
    private static final byte[] BYTES = "abc".getBytes(StandardCharsets.US_ASCII);

    private static File download(UpdateFiles files) throws IOException {
        TagUpdates.Release release = expect(TAG, new Reply("[" + release(TAG, "[" + GOOD + "]") + "]"));
        script(new Reply(APK, 200, BYTES, null));
        File staged = UpdateDownload.fetch(release, files.downloadDirectory(), () -> false, n -> {});
        done();
        check(files.resolve(UpdateFiles.uri(staged)) == null);
        return staged;
    }

    private static void reject(UpdateFiles files, File staging, long size) {
        try { files.publishVerified(staging, size); throw new AssertionError("published invalid file"); }
        catch (IOException expected) { }
    }

    public static void main(String[] args) throws Exception {
        Path home = Files.createTempDirectory(new File(args[0]).toPath(), "installer-").toAbsolutePath();
        Path real = Files.createDirectory(home.resolve("private"));
        Path alias = Files.createSymbolicLink(home.resolve("alias"), real);
        UpdateFiles sender = new UpdateFiles(alias.toFile());
        File staged = download(sender);
        reject(sender, staged, BYTES.length + 1);
        File first = sender.publishVerified(staged, BYTES.length);
        String uri = UpdateFiles.uri(first);
        check(!staged.exists() && uri.startsWith("content://net.pawprint.p1.updates/verified-"));
        check(Files.getPosixFilePermissions(first.toPath()).equals(PosixFilePermissions.fromString("r--------")));
        // A valid Android private-directory alias used to fail the raw == canonical comparison.
        check(!first.equals(first.getCanonicalFile()) && first.equals(sender.resolve(uri)));

        // A fresh store after a long delay can resolve/open repeatedly, even during a retry.
        long hour = 60 * 60 * 1000L, now = System.currentTimeMillis();
        check(first.setLastModified(now - 23 * hour));
        UpdateFiles provider = new UpdateFiles(real.toFile());
        provider.prune();
        try (InputStream pending = Files.newInputStream(provider.resolve(uri).toPath())) {
            File second = sender.publishVerified(download(sender), BYTES.length);
            String retry = UpdateFiles.uri(second);
            check(!uri.equals(retry) && provider.resolve(retry) != null);
            check(second.delete() && provider.resolve(retry) == null);
            check(Arrays.equals(BYTES, Files.readAllBytes(provider.resolve(uri).toPath())));
            check(pending.read() == 'a' && pending.read() == 'b' && pending.read() == 'c' && pending.read() < 0);
        }

        String base = uri.substring(0, uri.lastIndexOf('/') + 1);
        String name = first.getName();
        for (String invalid : new String[]{null, "", base, first.toURI().toString(), uri + "?a", uri + "#b",
                uri + "/", base + "/" + name, base + "../updates/" + name, base + "%2e%2e%2f" + name,
                uri.replace(".updates/", ".updates.other/"), uri.replace("verified-", "%76erified-"),
                uri.replace("verified-", "checking-"), uri.replace(".apk", ".tmp")}) {
            check(provider.resolve(invalid) == null);
        }

        File orphan = download(sender);
        File unrelated = Files.write(first.toPath().resolveSibling("pawprint-other.txt"), BYTES).toFile();
        check(unrelated.setLastModified(now - 25 * hour));
        reject(sender, unrelated, BYTES.length);
        check(first.setLastModified(now - 25 * hour) && orphan.setLastModified(now - 25 * hour));
        check(provider.resolve(uri) == null && first.exists()); // Expiry doesn't depend on another page load.
        provider.prune();
        check(!first.exists() && !orphan.exists() && unrelated.exists());

        Path target = first.toPath();
        Files.write(target, new byte[]{1});
        check(provider.resolve(uri) == null); // A truncated file is not the verified size.
        Files.delete(target);
        Path outside = Files.write(home.resolve("pawprint-other.apk"), BYTES);
        reject(sender, outside.toFile(), BYTES.length);
        Files.createSymbolicLink(target, outside);
        check(provider.resolve(uri) == null);
        Files.delete(target);
        File other = sender.publishVerified(download(sender), BYTES.length);
        Files.createSymbolicLink(target, other.toPath());
        check(provider.resolve(uri) == null); // Even a link to another APK inside the inbox is invalid.
        Path fakeRoot = Files.createDirectory(home.resolve("other"));
        Files.createSymbolicLink(fakeRoot.resolve("updates"), other.getParentFile().toPath());
        UpdateFiles linked = new UpdateFiles(fakeRoot.toFile());
        check(linked.resolve(UpdateFiles.uri(other)) == null);
        try { linked.downloadDirectory(); throw new AssertionError("followed a linked updates directory"); }
        catch (IOException expected) { }
        System.out.println("APK handoff: aliases, private staging, delayed reopen, retry, expiry, size and links: OK");
    }
}
