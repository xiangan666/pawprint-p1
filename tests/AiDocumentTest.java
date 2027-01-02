package net.pawprint.p1;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

public final class AiDocumentTest {
    private static final String BASE = "http://schemas.openxmlformats.org/";
    private static final String REL = BASE + "officeDocument/2006/relationships";
    private static final String RELS = "<Relationships xmlns=\"" + BASE + "package/2006/relationships\">";
    private static final String WORD = "<w:document xmlns:w=\"" + BASE + "wordprocessingml/2006/main\"><w:body>";
    private static final String END = "</w:body></w:document>";
    private static final String XL = " xmlns=\"" + BASE + "spreadsheetml/2006/main\"";
    private static final String PPT = " xmlns:p=\"" + BASE + "presentationml/2006/main\"";
    private static final String IDS = " xmlns:r=\"" + REL + "\"";
    private static final String DOC = "word/document.xml";
    private static final String SECRET = "虚构私密标记";

    private static void check(boolean ok) {
        if (!ok) throw new AssertionError();
    }

    private static byte[] bytes(String text) { return text.getBytes(StandardCharsets.UTF_8); }

    private static String read(String name, byte[] data) throws IOException {
        return AiDocument.read(name, new ByteArrayInputStream(data));
    }

    private static void reject(String name, byte[] data) throws IOException {
        reject(name, new ByteArrayInputStream(data));
    }

    private static void reject(String name, InputStream in) throws IOException {
        try { AiDocument.read(name, in); }
        catch (AiDocument.Failure e) {
            check(e.getMessage().matches(".*[一-龥].*") && !e.getMessage().contains(SECRET));
            check(e.getCause() == null && e.getSuppressed().length == 0);
            return;
        }
        throw new AssertionError("应拒绝无效附件");
    }

    private static String repeat(String text, int count) {
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < count; i++) out.append(text);
        return out.toString();
    }

    private static void plain() throws IOException {
        String text = "印记 🐾\r\n品名,价格\n乌龙茶,7.50\n";
        for (String name : new String[]{"清单.TXT", "笔记.md", "清单.csv", "模板.paw.json", "a.xml",
                "main.py", "index.ts", "A.java", "a.yml", "a.conf", "README", ""}) {
            check(read(name, bytes("\ufeff" + text)).equals(text));
        }
        int limit = 256 * 1024;
        String full = repeat("印", limit / 3) + "a";
        check(read("a.txt", bytes(full)).equals(full));
        ByteArrayInputStream overflow = new ByteArrayInputStream(bytes(full + "ab"));
        reject("a.txt", overflow);
        check(overflow.available() == 1);
        for (String bad : new String[]{"", "\ufeff \r\n\t　\u00a0\u200b", "a\0b", "a\u0001", "%PDF-1.5\n"})
            reject("a.txt", bytes(bad));
        for (String name : new String[]{"a.doc", "a.XLS", "a.ppt", "a.docm", "a.bin", "a.pdf", "a.png", "a.docx"})
            reject(name, bytes(text));
        reject("a.txt", new byte[]{(byte) 0xe4, (byte) 0xbd});
        reject(SECRET + ".txt", new InputStream() {
            public int read() throws IOException { throw new IOException(SECRET); }
        });
        reject("a.txt", new InputStream() {
            public int read() { return -1; }
            public int read(byte[] b, int off, int len) { return 0; }
        });
    }

    private static String link(String id, String type, String path) {
        return "<Relationship Id=\"" + id + "\" Type=\"" + REL + "/" + type + "\" Target=\"" + path + "\"/>";
    }

    private static void entry(ZipOutputStream zip, String name, String xml) throws IOException {
        zip.putNextEntry(new ZipEntry(name));
        zip.write(bytes(xml));
        zip.closeEntry();
    }

    private static byte[] office(String root, String... parts) throws IOException {
        String format = root.equals(DOC) ? "wordprocessingml.document" : root.startsWith("xl/")
                ? "spreadsheetml.sheet" : "presentationml.presentation";
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(out)) {
            entry(zip, "[Content_Types].xml", "<Types xmlns=\"" + BASE + "package/2006/content-types\">"
                    + "<Override PartName=\"/" + root + "\" ContentType=\"application/vnd.openxmlformats-officedocument."
                    + format + ".main+xml\"/></Types>");
            entry(zip, "_rels/.rels", RELS + link("rId1", "officeDocument", root) + "</Relationships>");
            for (int i = 0; i < parts.length; i += 2) entry(zip, parts[i], parts[i + 1]);
        }
        return out.toByteArray();
    }

    private static String paragraph(String value) { return "<w:p><w:r><w:t>" + value + "</w:t></w:r></w:p>"; }

    private static void word() throws IOException {
        String body = "<w:p><w:pPr><w:tabs><w:tab w:pos=\"708\"/></w:tabs></w:pPr>"
                + "<w:r><w:t>小爪&amp;茶</w:t><w:tab/><w:t>7</w:t><w:br/><w:t>第二行</w:t>"
                + "<w:instrText>" + SECRET + "</w:instrText></w:r></w:p>" + paragraph("🐾")
                + "<w:tbl><w:tr><w:tc>" + paragraph("甲") + "</w:tc><w:tc>" + paragraph("乙") + "</w:tc></w:tr></w:tbl>";
        byte[] doc = office(DOC, "word/header1.xml", WORD + paragraph(SECRET) + END, DOC,
                "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" + WORD + body + END);
        check(read("文档.DoCx", doc).equals("小爪&茶\t7\n第二行\n🐾\n甲\t乙"));
        String full = repeat("x", 256 * 1024);
        check(read("a.docx", office(DOC, DOC, WORD + paragraph(full) + END)).equals(full));
        reject("a.txt", doc);
        reject("a.xlsx", doc);
        reject("a.docx", Arrays.copyOf(doc, doc.length - 1));
        ByteBuffer bad = ByteBuffer.wrap(doc.clone()).order(ByteOrder.LITTLE_ENDIAN);
        int directory = bad.getInt(doc.length - ZipInputStream.ENDHDR + ZipInputStream.ENDOFF);
        bad.putInt(directory + ZipInputStream.CENOFF, -1);
        reject("a.docx", bad.array());
        doc[6] |= 1; // ZIP 本地文件头加密标记
        reject("a.docx", doc);
        reject("a.docx", new byte[]{(byte) 0xd0, (byte) 0xcf, 0x11, (byte) 0xe0, (byte) 0xa1, (byte) 0xb1, 0x1a, (byte) 0xe1});
        reject("a.docx", office(DOC, "word/header1.xml", WORD + body + END));
        reject("a.docx", office(DOC, DOC, WORD + paragraph("　") + END));
        reject("a.docx", office(DOC, DOC, WORD + paragraph(SECRET)));
        reject("a.docx", office(DOC, DOC, "<!DOCTYPE w:document>" + WORD + body + END));
        reject("a.docx", office(DOC, DOC, "<!DOCTYPE w:document [<!ENTITY e SYSTEM 'urn:example:blocked'>]>"
                + WORD + paragraph("&e;") + END));
        reject("a.docx", office(DOC, DOC, WORD + repeat("<w:r>", 70) + body + repeat("</w:r>", 70) + END));
        reject("a.docx", office(DOC, DOC, WORD + paragraph(repeat("猫", 90000)) + END));
    }

    private static String sheet(String rows) {
        return "<worksheet" + XL + "><sheetData>" + rows + "</sheetData></worksheet>";
    }

    private static byte[] workbook(String rows) throws IOException { return workbook(rows, "青"); }

    private static byte[] workbook(String rows, String shared) throws IOException {
        String root = "xl/workbook.xml";
        return office(root, "xl/worksheets/sheet1.xml", sheet("<row><c t=\"str\"><v>收尾</v></c></row>"),
                "xl/worksheets/sheet10.xml", sheet(rows), root, "<workbook" + XL + IDS + "><sheets>"
                    + "<sheet name=\"价目表\" r:id=\"s2\"/><sheet name=\"备注\" r:id=\"s1\"/></sheets></workbook>",
                "xl/_rels/workbook.xml.rels", RELS + link("s1", "worksheet", "worksheets/sheet1.xml")
                    + link("s2", "worksheet", "/xl/worksheets/sheet10.xml")
                    + link("strings", "sharedStrings", "sharedStrings.xml") + "</Relationships>",
                "xl/sharedStrings.xml", "<sst" + XL + "><si><r><t>" + shared + "</t></r><r><t>茶</t></r><rPh><t>"
                    + SECRET + "</t></rPh></si></sst>");
    }

    private static void excel() throws IOException {
        String rows = "<row r=\"1\"><c r=\"A1\" t=\"s\"><v>0</v></c><c r=\"C1\"><v>12.5</v></c></row>"
                + "<row r=\"3\"><c r=\"A3\" t=\"inlineStr\"><is><r><t>特</t></r><r><t>价</t></r></is></c>"
                + "<c r=\"B3\"><f>" + SECRET + "</f><v>9</v></c><c t=\"b\"><v>1</v></c></row>";
        String text = read("价目.xlsx", workbook(rows));
        check(text.contains("青茶\t\t12.5\n\n特价\t9\tTRUE") && !text.contains(SECRET));
        check(text.contains("价目表") && text.indexOf("价目表") < text.indexOf("备注") && text.indexOf("备注") < text.indexOf("收尾"));
        reject("a.xlsx", workbook("<row><c t=\"s\"><v>9</v></c></row>"));
        reject("a.xlsx", workbook("<row><c r=\"XFE1\"><v>1</v></c></row>"));
        reject("a.xlsx", workbook("<row r=\"1048576\"><c><v>1</v></c></row>"));
        reject("a.xlsx", workbook("<row>" + repeat("<c t=\"s\"><v>0</v></c>", 100) + "</row>", repeat("x", 4096)));
    }

    private static String slide(String text) {
        return "<p:sld" + PPT + " xmlns:a=\"" + BASE + "drawingml/2006/main\"><p:cSld><p:spTree><p:sp><p:txBody>"
                + "<a:p><a:r><a:t>" + text + "</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>";
    }

    private static byte[] deck(String firstTarget, String first, String last) throws IOException {
        String root = "ppt/presentation.xml";
        return office(root, "ppt/slides/slide2.xml", slide(last), "ppt/notesSlides/notesSlide1.xml", slide(SECRET),
                "ppt/slides/slide10.xml", slide(first), "ppt/_rels/presentation.xml.rels", RELS
                    + link("r2", "slide", "slides/slide2.xml") + link("r1", "slide", firstTarget) + "</Relationships>",
                root, "<p:presentation" + PPT + IDS + "><p:sldIdLst><p:sldId id=\"256\" r:id=\"r1\"/>"
                    + "<p:sldId id=\"257\" r:id=\"r2\"/></p:sldIdLst></p:presentation>");
    }

    private static void presentation() throws IOException {
        String text = read("示例.pptx", deck("slides/slide10.xml", "开场", "尾页"));
        check(text.contains("开场") && text.indexOf("开场") < text.indexOf("尾页") && !text.contains(SECRET));
        reject("a.pptx", deck("slides/slide10.xml", " ", ""));
        reject("a.pptx", deck("https://example.invalid/slides/slide10.xml", "开场", "结尾"));
        reject("a.pptx", deck("slides/slide7.xml", "缺页", "尾页"));
    }

    private static void inputLimit() throws IOException {
        ByteArrayInputStream large = new ByteArrayInputStream(new byte[8 * 1024 * 1024 + 2]);
        reject("a.docx", large);
        check(large.available() == 1);
    }

    private static void bounds() throws IOException {
        String[] parts = new String[2 * 513];
        parts[0] = DOC;
        parts[1] = WORD + paragraph("正文") + END;
        for (int i = 2; i < parts.length; i += 2) {
            parts[i] = "word/media/" + i;
            parts[i + 1] = "";
        }
        reject("a.docx", office(DOC, parts));
        String block = repeat("x", 1024 * 1024);
        reject("a.docx", office(DOC, DOC, WORD + "<!--" + block + block + "-->" + paragraph("x") + END));
        reject("a.docx", office(DOC, DOC, WORD + repeat("<w:r/>", 100000) + paragraph("正文") + END));
        for (int i = 2; i < 34; i += 2) parts[i + 1] = block;
        check(read("a.docx", office(DOC, Arrays.copyOf(parts, 32))).equals("正文"));
        reject("a.docx", office(DOC, Arrays.copyOf(parts, 34))); // 忽略的媒体也计入解压总量
    }

    public static void main(String[] args) throws IOException {
        plain();
        word();
        excel();
        presentation();
        inputLimit();
        bounds();
    }
}
