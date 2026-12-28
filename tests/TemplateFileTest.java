package net.pawprint.p1;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

public final class TemplateFileTest {
    private interface Operation { void run() throws IOException; }

    private static void check(boolean condition) {
        if (!condition) throw new AssertionError();
    }

    private static void rejected(Class<? extends IOException> type, Operation task) {
        try { task.run(); }
        catch (IOException e) {
            if (type.isInstance(e)) return;
            throw new AssertionError(e);
        }
        throw new AssertionError("Expected " + type.getName());
    }

    private static String repeated(char c, int count) {
        char[] chars = new char[count];
        Arrays.fill(chars, c);
        return new String(chars);
    }

    private static void roundTrip(String text) throws IOException {
        ByteBuffer out = TemplateFile.encode(text);
        byte[] expected = text.getBytes(StandardCharsets.UTF_8);
        check(out.remaining() == expected.length);
        for (int i = 0; i < expected.length; i++) check(out.get(i) == expected[i]);
        check(TemplateFile.read(new ByteArrayInputStream(out.array(), 0, out.remaining())).equals(text));
    }

    public static void main(String[] args) throws IOException {
        check(TemplateFile.title(" ../设计:01/P1.PAW.JSON ").equals("设计_01_P1.paw.json"));
        check(TemplateFile.title("\n/..\\\u202e").equals("爪印模板.paw.json"));
        check(TemplateFile.title(repeated('猫', 200)).equals(repeated('猫', 48) + ".paw.json"));
        roundTrip("{\"templates\":[{\"name\":\"工牌🐾\"},{\"name\":\"P1\\n\\\"A\\\"\"}]}");
        roundTrip(repeated('x', 8191) + "🐱"); // UTF-8 scalar spans a buffer boundary
        rejected(IOException.class, () -> TemplateFile.read(new ByteArrayInputStream(new byte[0])));
        rejected(IOException.class, () -> TemplateFile.encode(""));
        rejected(CharacterCodingException.class, () -> TemplateFile.encode("X\ud800"));
        rejected(CharacterCodingException.class, () -> TemplateFile.read(new ByteArrayInputStream(new byte[]{(byte)0xe5,(byte)0x80})));
        rejected(CharacterCodingException.class, () -> TemplateFile.read(new ByteArrayInputStream(new byte[]{(byte)0xc0,(byte)0x80})));

        final int limit = 12 * 1024 * 1024;
        String full = repeated('印', limit / 3);
        roundTrip(full);
        rejected(TemplateFile.TooLarge.class, () -> TemplateFile.encode(full + "x"));
        ByteArrayInputStream oversized = new ByteArrayInputStream(new byte[limit + 2]);
        rejected(TemplateFile.TooLarge.class, () -> TemplateFile.read(oversized));
        check(oversized.available() == 1); // bail out at limit + 1, even if more data follows
        System.out.println("Template files: UTF-8, filename, round trip and 12 MiB byte limits OK");
    }
}
