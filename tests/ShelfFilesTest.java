package net.pawprint.p1;

import java.io.DataInputStream;
import java.io.File;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;

public final class ShelfFilesTest {
    private static final int LIMIT = 20 * 1024 * 1024;

    private static void check(boolean condition) {
        if (!condition) throw new AssertionError();
    }

    private static String repeat(char c, int count) {
        char[] chars = new char[count];
        Arrays.fill(chars, c);
        return new String(chars);
    }

    private static void rejected(ShelfFiles files, String key) {
        check(files.get(key) == null && !files.put(key, "{}") && !files.remove(key));
    }

    public static void main(String[] args) throws Exception {
        Path home = Files.createTempDirectory(new File(args[0]).toPath(), "shelf-test-").toAbsolutePath();
        Path dir = home.resolve("shelf"), root = dir.resolve("root.json");
        ShelfFiles files = new ShelfFiles(dir.toFile());
        check(files.get("root").isEmpty() && files.remove("root") && !Files.exists(dir));
        String first = "{\"标题\":\"烘焙工具 🐾\",\"标签\":[1,2]}";
        check(files.put("root", first) && files.get("root").equals(first));
        check(Arrays.equals(Files.readAllBytes(root), first.getBytes(StandardCharsets.UTF_8)));
        String next = "{\"版\":2}";
        // Readers that opened the old file must not see an in-place truncate/rewrite.
        try (DataInputStream old = new DataInputStream(Files.newInputStream(root))) {
            check(files.put("root", next) && new ShelfFiles(dir.toFile()).get("root").equals(next));
            byte[] snapshot = new byte[first.getBytes(StandardCharsets.UTF_8).length];
            old.readFully(snapshot);
            check(first.equals(new String(snapshot, StandardCharsets.UTF_8)) && old.read() == -1);
        }
        String longest = "a" + repeat('9', 60);
        check(files.put(longest, first) && files.put("x", next));
        check(files.get(longest).equals(first) && files.get("x").equals(next));
        for (String key : new String[]{null, "", "0abc", "Root", "r_1", "r-1", "a\n", "中文", longest + "x",
                "../other", "/tmp/other", "a\\b", "root.json", ".", "..", "a\0b"}) rejected(files, key);

        // A late encoding error occurs after the temporary file has already received bytes.
        check(!files.put("root", null) && !files.put("root", ""));
        check(!files.put("root", repeat('x', 16384) + "\ud800"));
        check(next.equals(files.get("root")));
        String split = repeat('a', 8191) + "🐾" + repeat('字', 8192);
        check(files.put("split", split) && split.equals(files.get("split")) && files.remove("split"));
        // Two quotes plus 3 bytes for each CJK character land exactly on 20 MiB.
        String full = "\"" + repeat('印', LIMIT / 3) + "\"";
        check(files.put("big", full) && Files.size(dir.resolve("big.json")) == LIMIT);
        check(full.equals(files.get("big")));
        check(!files.put("root", full + " ") && next.equals(files.get("root")));
        try (DirectoryStream<Path> staged = Files.newDirectoryStream(dir, "*.tmp")) {
            check(!staged.iterator().hasNext());
        }
        try (RandomAccessFile big = new RandomAccessFile(dir.resolve("big.json").toFile(), "rw")) {
            big.setLength(LIMIT + 1L);
        }
        check(files.get("big") == null && files.remove("big"));
        Files.write(dir.resolve("bad.json"), new byte[]{(byte) 0xff});
        check(files.get("bad") == null && files.remove("bad"));
        Files.createFile(dir.resolve("zero.json"));
        check(files.get("zero") == null && files.remove("zero"));
        Files.createDirectory(dir.resolve("folder.json"));
        rejected(files, "folder");
        check(Files.isDirectory(dir.resolve("folder.json")));

        Path outside = Files.write(home.resolve("other.json"), first.getBytes(StandardCharsets.UTF_8));
        Files.createSymbolicLink(dir.resolve("link.json"), outside);
        rejected(files, "link");
        Path linkedDir = Files.createSymbolicLink(home.resolve("alias"), home);
        rejected(new ShelfFiles(linkedDir.toFile()), "other");
        rejected(new ShelfFiles(outside.toFile()), "root");
        check(Arrays.equals(Files.readAllBytes(outside), first.getBytes(StandardCharsets.UTF_8)));

        check(files.remove("root") && files.remove("root") && files.get("root").isEmpty());
        check(files.get(longest).equals(first) && files.get("x").equals(next));
        check(files.remove(longest) && files.remove(longest) && files.remove("x"));
        for (int i=0; i<128; i++) check(files.put("d" + i, Integer.toString(i)));
        for (int i=0; i<128; i++) check(Integer.toString(i).equals(files.get("d" + i)));
        System.out.println("Private shelf: UTF-8 roundtrip, replacement, failure recovery, byte limits, paths and deletion: OK");
    }
}
