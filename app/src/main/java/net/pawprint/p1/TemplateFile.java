package net.pawprint.p1;

import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CoderResult;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/** A file may contain one template or a bundle. Only the editor interprets its JSON. */
final class TemplateFile {
    static final int MAX_BYTES = 12 * 1024 * 1024;
    static final class TooLarge extends IOException {}

    static String title(String name) {
        String stem = name.substring(0, Math.min(128, name.length())).trim()
                .replaceFirst("(?i)(?:\\.paw)?\\.json$", "")
                .replaceAll("[^\\p{L}\\p{N}_-]+", "_").replaceAll("^_+|_+$", "");
        if (stem.isEmpty()) stem = "爪印模板";
        int length = Math.min(48, stem.codePointCount(0, stem.length()));
        return stem.substring(0, stem.offsetByCodePoints(0, length)) + ".paw.json";
    }

    // Reject malformed UTF-16 and oversize exports before asking for a destination.
    static ByteBuffer encode(String text) throws IOException {
        if (text.isEmpty()) throw new IOException();
        if (text.length() > MAX_BYTES) throw new TooLarge();
        ByteBuffer bytes = ByteBuffer.allocate(Math.min(MAX_BYTES, text.length() * 3));
        CoderResult result = StandardCharsets.UTF_8.newEncoder().encode(CharBuffer.wrap(text), bytes, true);
        if (result.isOverflow()) throw new TooLarge();
        if (result.isError()) result.throwException();
        bytes.flip();
        return bytes;
    }

    // A document provider may not report its size or support seeking. Read at most
    // one byte past the limit and never replace invalid UTF-8 with a different character.
    static String read(InputStream in) throws IOException {
        if (in == null) throw new IOException();
        byte[] bytes = new byte[8192];
        int used = 0;
        while (true) {
            if (used == bytes.length) bytes = Arrays.copyOf(bytes, Math.min(MAX_BYTES + 1, used * 2));
            int n = in.read(bytes, used, bytes.length - used);
            if (n == -1) break;
            if (n == 0) throw new IOException();
            used += n;
            if (used > MAX_BYTES) throw new TooLarge();
        }
        if (used == 0) throw new IOException();
        return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes, 0, used)).toString();
    }
}
