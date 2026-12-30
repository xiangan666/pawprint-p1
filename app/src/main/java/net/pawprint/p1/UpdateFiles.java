package net.pawprint.p1;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static java.nio.file.LinkOption.NOFOLLOW_LINKS;
import static java.nio.file.StandardCopyOption.ATOMIC_MOVE;

/** Private installer inbox. The provider can reopen a grant without the Activity or its process. */
final class UpdateFiles {
    private static final String BASE = "content://net.pawprint.p1.updates/";
    private static final Pattern VERIFIED = Pattern.compile(
            "verified-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}-([1-9][0-9]*)\\.apk");
    private static final long KEEP_MS = 24 * 60 * 60 * 1000L;
    private final File directory;

    UpdateFiles(File noBackupDir) { directory = new File(Objects.requireNonNull(noBackupDir), "updates"); }

    File downloadDirectory() throws IOException {
        Files.createDirectories(directory.toPath());
        if (!Files.isDirectory(directory.toPath(), NOFOLLOW_LINKS)) throw new IOException();
        return directory;
    }

    private boolean ownFile(File file) throws IOException {
        // Android may alias a parent of the app's private directory. Compare canonical parents,
        // not a raw path to its canonical spelling. Never follow a link at updates/ or its leaf.
        return Files.isDirectory(directory.toPath(), NOFOLLOW_LINKS)
                && Files.isRegularFile(file.toPath(), NOFOLLOW_LINKS)
                && directory.getCanonicalFile().equals(file.getCanonicalFile().getParentFile());
    }

    private static boolean stagingName(String name) { return name.startsWith("pawprint-") && name.endsWith(".apk"); }

    /** Called only after the digest, package, version and signing certificate checks pass. */
    File publishVerified(File staging, long size) throws IOException {
        if (!stagingName(staging.getName()) || !ownFile(staging) || size <= 0
                || staging.length() != size || !staging.setReadOnly()) throw new IOException();
        File apk = new File(directory, "verified-" + UUID.randomUUID() + "-" + size + ".apk");
        Files.move(staging.toPath(), apk.toPath(), ATOMIC_MOVE);
        return apk;
    }

    static String uri(File file) { return BASE + file.getName(); }

    private static boolean fresh(File file) {
        long modified = file.lastModified(), now = System.currentTimeMillis();
        return modified > now - KEEP_MS && modified <= now;
    }

    File resolve(String uri) {
        if (uri == null || !uri.startsWith(BASE)) return null;
        String name = uri.substring(BASE.length());
        Matcher token = VERIFIED.matcher(name);
        if (!token.matches()) return null;
        File file = new File(directory, name);
        try {
            if (ownFile(file) && token.group(1).equals(Long.toString(file.length())) && fresh(file)) return file;
        } catch (IOException | SecurityException ignored) { }
        return null;
    }

    void prune() {
        if (!Files.isDirectory(directory.toPath(), NOFOLLOW_LINKS)) return;
        File[] files = directory.listFiles();
        if (files == null) return;
        for (File file : files) {
            String name = file.getName();
            if ((stagingName(name) || VERIFIED.matcher(name).matches())
                    && Files.isRegularFile(file.toPath(), NOFOLLOW_LINKS) && !fresh(file)) file.delete();
        }
    }
}
