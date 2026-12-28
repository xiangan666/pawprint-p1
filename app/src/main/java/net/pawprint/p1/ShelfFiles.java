package net.pawprint.p1;

import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CharsetEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.regex.Pattern;

import static java.nio.file.LinkOption.NOFOLLOW_LINKS;
import static java.nio.file.StandardCopyOption.ATOMIC_MOVE;
import static java.nio.file.StandardCopyOption.REPLACE_EXISTING;
import static java.nio.file.StandardOpenOption.READ;
import static java.nio.file.StandardOpenOption.WRITE;

/** Private, flat store. Only the editor knows the structure of root and which records are live. */
final class ShelfFiles {
    private static final Pattern KEY = Pattern.compile("[a-z][a-z0-9]{0,60}");
    private static final int MAX_BYTES = 20 * 1024 * 1024;
    private static final int BLOCK = 8192;
    private final File directory;

    ShelfFiles(File dir) { directory = dir; }

    // null means a genuinely absent record. Permission errors and links are not absence.
    private Path record(String key, boolean create) throws IOException {
        if (directory == null || key == null || !KEY.matcher(key).matches()) throw new IOException();
        Path dir = directory.toPath();
        if (create) Files.createDirectories(dir);
        if (!Files.isDirectory(dir, NOFOLLOW_LINKS)) {
            if (!create && Files.notExists(dir, NOFOLLOW_LINKS)) return null;
            throw new IOException();
        }
        Path path = dir.resolve(key + ".json");
        if (!Files.isRegularFile(path, NOFOLLOW_LINKS)) {
            if (!Files.notExists(path, NOFOLLOW_LINKS)) throw new IOException();
            if (!create) return null;
        }
        return path;
    }

    synchronized String get(String key) {
        try {
            Path path = record(key, false);
            if (path == null) return "";
            try (FileChannel file = FileChannel.open(path, READ, NOFOLLOW_LINKS)) {
                long size = file.size();
                if (size <= 0 || size > MAX_BYTES) return null;
                // Decode incrementally. A byte count is an upper bound, not the length in chars.
                ByteBuffer bytes = ByteBuffer.allocate(Math.min((int) size, BLOCK));
                CharsetDecoder decoder = StandardCharsets.UTF_8.newDecoder();
                CharBuffer chars = CharBuffer.allocate(bytes.capacity());
                StringBuilder text = new StringBuilder((int) size);
                long remaining = size;
                while (remaining > 0) {
                    int n = file.read(bytes);
                    if (n <= 0 || n > remaining) return null;
                    remaining -= n;
                    bytes.flip();
                    if (!decoder.decode(bytes, chars, remaining == 0).isUnderflow()) return null;
                    if (remaining == 0 && !decoder.flush(chars).isUnderflow()) return null;
                    text.append(chars.array(), 0, chars.position());
                    chars.clear();
                    bytes.compact(); // Preserve a partial multi-byte sequence until the next read.
                }
                return file.size() == size ? text.toString() : null;
            }
        } catch (IOException | RuntimeException | OutOfMemoryError failure) { return null; }
    }

    synchronized boolean put(String key, String json) {
        if (json == null || json.isEmpty() || json.length() > MAX_BYTES) return false;
        Path temp = null;
        try {
            Path path = record(key, true);
            temp = Files.createTempFile(path.getParent(), ".pending-", ".tmp");
            try (FileChannel file = FileChannel.open(temp, WRITE, NOFOLLOW_LINKS)) {
                // Stream strict UTF-8 to avoid a second full-size copy of a large template.
                CharsetEncoder encoder = StandardCharsets.UTF_8.newEncoder();
                CharBuffer text = CharBuffer.allocate(Math.min(BLOCK, json.length()));
                ByteBuffer bytes = ByteBuffer.allocate(text.capacity() * 3);
                int size = 0;
                for (int offset=0; offset<json.length();) {
                    int end = Math.min(json.length(), offset + text.remaining());
                    text.put(json, offset, end);
                    text.flip();
                    boolean last = end == json.length();
                    if (!encoder.encode(text, bytes, last).isUnderflow()) return false;
                    if (last && !encoder.flush(bytes).isUnderflow()) return false;
                    size += bytes.position();
                    if (size > MAX_BYTES) return false;
                    bytes.flip();
                    while (bytes.hasRemaining()) {
                        if (file.write(bytes) <= 0) return false;
                    }
                    text.compact(); // A high surrogate may straddle the block boundary.
                    bytes.clear();
                    offset = end;
                }
                file.force(true);
            }
            // Never delete the previous version or fall back to a non-atomic copy.
            Files.move(temp, path, ATOMIC_MOVE, REPLACE_EXISTING);
            temp = null;
            syncDirectory(path.getParent());
            return true;
        } catch (IOException | RuntimeException | OutOfMemoryError failure) {
            return false;
        } finally {
            if (temp != null) {
                try { Files.deleteIfExists(temp); } catch (IOException | RuntimeException | OutOfMemoryError ignored) {}
            }
        }
    }

    synchronized boolean remove(String key) {
        try {
            Path path = record(key, false);
            if (path != null && Files.deleteIfExists(path)) syncDirectory(path.getParent());
            return true;
        } catch (IOException | RuntimeException | OutOfMemoryError failure) { return false; }
    }

    // Some providers cannot open a directory as a channel. The rename/delete has already committed.
    private static void syncDirectory(Path dir) {
        try (FileChannel folder = FileChannel.open(dir, READ, NOFOLLOW_LINKS)) {
            folder.force(true);
        } catch (IOException | RuntimeException | OutOfMemoryError unsupported) {}
    }
}
