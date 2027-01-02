package net.pawprint.p1;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.StringReader;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import javax.xml.parsers.ParserConfigurationException;
import javax.xml.parsers.SAXParserFactory;
import org.xml.sax.Attributes;
import org.xml.sax.InputSource;
import org.xml.sax.SAXException;
import org.xml.sax.XMLReader;
import org.xml.sax.helpers.DefaultHandler;

/** 只返回供本次预览和发送的文字。输入流由选择器的调用方关闭。 */
final class AiDocument {
    private static final int TEXT_LIMIT = 256 * 1024;
    private static final int ZIP_LIMIT = 8 * 1024 * 1024;
    private static final int EXPANDED_LIMIT = 16 * 1024 * 1024;
    private static final int XML_LIMIT = 2 * 1024 * 1024;
    private static final int ENTRY_LIMIT = 512;
    private static final String INVALID = "文档格式不符、已损坏或已加密，请另存为未加密的文件";
    private static final String LARGE = "文档过大或结构过于复杂，请精简后再试";
    private static final String LONG_TEXT = "附件文字超过 256 KiB，请分段添加";
    private static final String EMPTY = "文件中没有可提取的文字";
    private static final Pattern TEXT = Pattern.compile("txt|md|markdown|mdx|csv|tsv|log|json|jsonl|jsonc|ndjson|xml|html?|xhtml|"
            + "yaml|yml|toml|ini|conf|config|cfg|properties|env|sql|css|scss|less|js|jsx|mjs|cjs|ts|tsx|vue|"
            + "java|kt|kts|gradle|py|rb|php|go|rs|swift|c|h|cc|hh|cpp|hpp|cs|m|mm|dart|lua|sh|bash|zsh|"
            + "bat|cmd|ps1|r|tex|rst|srt|vtt|diff|patch|gitignore|editorconfig");

    static final class Failure extends IOException {
        private static final long serialVersionUID = 1L;
        private Failure(String message) { super(message); }
    }

    static String read(String name, InputStream in) throws IOException {
        String ext = name == null || name.lastIndexOf('.') < 0 ? ""
                : name.substring(name.lastIndexOf('.') + 1).trim().toLowerCase(Locale.ROOT);
        boolean office = ext.equals("docx") || ext.equals("xlsx") || ext.equals("pptx");
        if (!office && !ext.isEmpty() && !TEXT.matcher(ext).matches())
            throw new Failure("不支持此格式，请选择 UTF-8 文本、DOCX、XLSX 或 PPTX 文件");
        if (in == null) throw new Failure("无法打开文件，请重新选择");
        try {
            byte[] bytes = load(in, office ? ZIP_LIMIT : TEXT_LIMIT, office ? "办公文件不能超过 8 MiB" : LONG_TEXT);
            if (bytes.length == 0) throw new Failure(EMPTY);
            if (office) return new Office(unpack(bytes)).extract(ext);
            String text = utf8(bytes);
            if (text.startsWith("%PDF-") || text.startsWith("{\\rtf")) throw new Failure(INVALID);
            for (int i = 0; i < text.length(); i++) {
                char c = text.charAt(i);
                if (Character.isISOControl(c) && c != '\n' && c != '\t' && c != '\r')
                    throw new Failure("请选择 UTF-8 编码的文本文件");
            }
            if (!visible(text)) throw new Failure(EMPTY);
            return text;
        } catch (Failure safe) {
            throw safe;
        } catch (SAXException e) {
            if (e.getException() instanceof Failure) throw (Failure) e.getException();
            throw new Failure(INVALID);
        } catch (IOException | ParserConfigurationException | RuntimeException e) {
            throw new Failure(office ? INVALID : "无法读取文件，请检查文件是否为 UTF-8 文本");
        }
    }

    private static boolean visible(String text) {
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (!Character.isWhitespace(c) && !Character.isSpaceChar(c) && Character.getType(c) != Character.FORMAT) return true;
        }
        return false;
    }

    private static String utf8(byte[] bytes) throws IOException {
        String text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
        return text.startsWith("\ufeff") ? text.substring(1) : text;
    }

    private static byte[] load(InputStream in, int limit, String error) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        for (;;) {
            int n = in.read(buffer, 0, Math.min(buffer.length, limit - out.size() + 1));
            if (n < 0) return out.toByteArray();
            if (n == 0) throw new IOException();
            if (n > limit - out.size()) throw new Failure(error);
            out.write(buffer, 0, n);
        }
    }

    private static final Pattern PART = Pattern.compile("\\[Content_Types\\]\\.xml|_rels/\\.rels|word/document\\.xml|"
            + "xl/(workbook\\.xml|_rels/workbook\\.xml\\.rels|sharedStrings\\.xml|worksheets/sheet[0-9]+\\.xml)|"
            + "ppt/(presentation\\.xml|_rels/presentation\\.xml\\.rels|slides/slide[0-9]+\\.xml)");

    private static Map<String, byte[]> unpack(byte[] data) throws IOException {
        Map<String, byte[]> parts = new HashMap<>();
        Map<String, ZipEntry> entries = new HashMap<>();
        int remaining = EXPANDED_LIMIT;
        byte[] buffer = new byte[8192];
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(data))) {
            ZipEntry item;
            while ((item = zip.getNextEntry()) != null) {
                String name = item.getName();
                if (entries.size() >= ENTRY_LIMIT || name.length() > 512) throw new Failure(LARGE);
                if (name.startsWith("/") || name.contains("\\") || name.contains("../") || entries.put(name, item) != null)
                    throw new Failure(INVALID);
                if (PART.matcher(name).matches()) {
                    byte[] xml = load(zip, Math.min(XML_LIMIT, remaining), LARGE);
                    remaining -= xml.length;
                    parts.put(name, xml);
                } else {
                    // closeEntry 也会解压余下数据。跳过的媒体同样逐块计入上限。
                    int n;
                    while ((n = zip.read(buffer, 0, Math.min(buffer.length, remaining + 1))) != -1) {
                        if (n == 0 || n > remaining) throw new Failure(LARGE);
                        remaining -= n;
                    }
                }
            }
        }
        checkDirectory(data, entries);
        return parts;
    }

    // ZipInputStream 只检查本地条目，截去中央目录仍可能正常结束。另核对完整目录及各条目的长度和 CRC。
    private static void checkDirectory(byte[] data, Map<String, ZipEntry> entries) throws IOException {
        ByteBuffer b = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
        int end = data.length - ZipInputStream.ENDHDR;
        int min = Math.max(0, end - 65535);
        while (end >= min && (b.getInt(end) != ZipInputStream.ENDSIG
                || end + ZipInputStream.ENDHDR + b.getChar(end + ZipInputStream.ENDCOM) != data.length)) end--;
        if (end < min || entries.isEmpty() || b.getChar(end + ZipInputStream.ENDTOT) != entries.size()
                || b.getChar(end + ZipInputStream.ENDSUB) != entries.size()) throw new Failure(INVALID);
        int pos = b.getInt(end + ZipInputStream.ENDOFF);
        if (pos < 0 || pos > end || b.getInt(end + ZipInputStream.ENDSIZ) != end - pos) throw new Failure(INVALID);
        while (pos < end) {
            if (end - pos < ZipInputStream.CENHDR || b.getInt(pos) != ZipInputStream.CENSIG) throw new Failure(INVALID);
            int length = b.getChar(pos + ZipInputStream.CENNAM);
            int offset = b.getInt(pos + ZipInputStream.CENOFF);
            if (offset < 0 || offset > pos - ZipInputStream.LOCHDR - length || b.getInt(offset) != ZipInputStream.LOCSIG
                    || b.getChar(offset + ZipInputStream.LOCNAM) != length || length > end - pos - ZipInputStream.CENHDR)
                throw new Failure(INVALID);
            ByteBuffer id = ByteBuffer.wrap(data, pos + ZipInputStream.CENHDR, length);
            if (!id.equals(ByteBuffer.wrap(data, offset + ZipInputStream.LOCHDR, length))) throw new Failure(INVALID);
            String name = StandardCharsets.UTF_8.newDecoder().decode(id).toString();
            ZipEntry entry = entries.remove(name);
            if (entry == null || (b.getChar(pos + ZipInputStream.CENFLG) & 1) != 0
                    || b.getChar(pos + ZipInputStream.CENHOW) != entry.getMethod()
                    || b.getInt(pos + ZipInputStream.CENCRC) != (int) entry.getCrc()
                    || b.getInt(pos + ZipInputStream.CENLEN) != entry.getSize()
                    || b.getInt(pos + ZipInputStream.CENSIZ) != entry.getCompressedSize()) throw new Failure(INVALID);
            pos += ZipInputStream.CENHDR + length + b.getChar(pos + ZipInputStream.CENEXT) + b.getChar(pos + ZipInputStream.CENCOM);
        }
        if (pos != end || !entries.isEmpty()) throw new Failure(INVALID);
    }

    private static final String NS = "http://schemas.openxmlformats.org/";
    private static final String STRICT = "http://purl.oclc.org/ooxml/";
    private static final String REL = NS + "officeDocument/2006/relationships";
    private static final String STRICT_REL = STRICT + "officeDocument/relationships";

    private static void require(boolean valid) throws SAXException {
        if (!valid) throw new SAXException();
    }

    private abstract static class Xml extends DefaultHandler {
        final String rootTag, main, strict;
        final String[] path = new String[64];
        int depth, count;

        Xml(String root, String ns) {
            rootTag = root;
            main = ns.startsWith("package/") ? NS + ns : NS + ns + "/2006/main";
            strict = STRICT + ns + "/main";
        }

        @Override public InputSource resolveEntity(String publicId, String systemId) throws SAXException {
            throw new SAXException();
        }

        @Override public final void startElement(String uri, String local, String q, Attributes a) throws SAXException {
            if (depth == path.length || ++count > 100000 || a.getLength() > 128) throw new SAXException(new Failure(LARGE));
            boolean own = main.equals(uri) || strict.equals(uri);
            if (depth == 0) require(own && rootTag.equals(local));
            if (depth > 0 && rootTag.equals("sld"))
                own = (NS + "drawingml/2006/main").equals(uri) || (STRICT + "drawingml/main").equals(uri);
            String tag = own ? local : "";
            path[depth++] = tag;
            start(tag, a);
        }

        @Override public final void endElement(String uri, String local, String q) throws SAXException {
            end(tag(0));
            depth--;
        }

        final String tag(int up) { return depth <= up ? "" : path[depth - up - 1]; }
        void start(String tag, Attributes a) throws SAXException {}
        void end(String tag) throws SAXException {}
    }

    private static final class Office {
        final Map<String, byte[]> parts;
        final XMLReader reader;
        final StringBuilder out = new StringBuilder();
        final List<String> shared = new ArrayList<>();
        boolean hasText;

        Office(Map<String, byte[]> parts) throws SAXException, ParserConfigurationException {
            this.parts = parts;
            SAXParserFactory factory = SAXParserFactory.newInstance();
            factory.setNamespaceAware(true);
            reader = factory.newSAXParser().getXMLReader();
        }

        void parse(String path, Xml handler) throws IOException, SAXException {
            byte[] bytes = parts.remove(path);
            require(bytes != null);
            // Android 的 SAX 实现未必支持禁用 DTD 的厂商特性。先严格解码，再把同一段无 DTD 的字符流交给 SAX。
            String xml = utf8(bytes);
            require(!xml.contains("<!DOCTYPE") && !xml.contains("<!ENTITY"));
            reader.setContentHandler(handler);
            reader.setErrorHandler(handler);
            reader.setEntityResolver(handler);
            reader.parse(new InputSource(new StringReader(xml)));
        }

        String extract(String ext) throws IOException, SAXException {
            boolean word = ext.equals("docx"), excel = ext.equals("xlsx");
            String root = word ? "word/document.xml" : excel ? "xl/workbook.xml" : "ppt/presentation.xml";
            String format = word ? "wordprocessingml.document" : excel ? "spreadsheetml.sheet" : "presentationml.presentation";
            String type = "application/vnd.openxmlformats-officedocument." + format + ".main+xml";
            parse("[Content_Types].xml", new Xml("Types", "package/2006/content-types") {
                boolean found;
                @Override void start(String tag, Attributes a) throws SAXException {
                    if (tag.equals("Override") && ("/" + root).equals(a.getValue("PartName"))) {
                        require(!found && type.equals(a.getValue("ContentType")));
                        found = true;
                    }
                }
                @Override void end(String tag) throws SAXException { if (tag.equals("Types")) require(found); }
            });
            Map<String, String> main = relationships("_rels/.rels", "officeDocument");
            require(main.size() == 1 && (main.containsValue(root) || main.containsValue("/" + root)));
            if (word) paragraphs(root, true);
            else pages(root, excel);
            if (!hasText) throw new Failure(EMPTY);
            trimBreak();
            String text = out.toString();
            if (text.getBytes(StandardCharsets.UTF_8).length > TEXT_LIMIT) throw new Failure(LONG_TEXT);
            return text;
        }

        Map<String, String> relationships(String path, String kind) throws IOException, SAXException {
            Map<String, String> links = new HashMap<>();
            parse(path, new Xml("Relationships", "package/2006/relationships") {
                @Override void start(String tag, Attributes a) throws SAXException {
                    String type = a.getValue("Type");
                    if (!tag.equals("Relationship") || !((REL + "/" + kind).equals(type)
                            || (STRICT_REL + "/" + kind).equals(type))) return;
                    String id = a.getValue("Id"), target = a.getValue("Target"), mode = a.getValue("TargetMode");
                    require((mode == null || mode.equals("Internal")) && id != null && target != null && links.put(id, target) == null);
                }
            });
            return links;
        }

        // 文件名中的数字不是页序。仅取主文档列出且关联到本包白名单条目的页。
        void pages(String root, boolean excel) throws IOException, SAXException {
            String base = excel ? "xl/" : "ppt/";
            String rels = excel ? "xl/_rels/workbook.xml.rels" : "ppt/_rels/presentation.xml.rels";
            Map<String, String> links = relationships(rels, excel ? "worksheet" : "slide");
            List<String[]> pages = new ArrayList<>();
            parse(root, new Xml(excel ? "workbook" : "presentation", excel ? "spreadsheetml" : "presentationml") {
                @Override void start(String tag, Attributes a) throws SAXException {
                    if (!tag.equals(excel ? "sheet" : "sldId") || !tag(1).equals(excel ? "sheets" : "sldIdLst")) return;
                    String id = a.getValue(REL, "id");
                    String target = links.remove(id == null ? a.getValue(STRICT_REL, "id") : id);
                    require(target != null && pages.size() < ENTRY_LIMIT);
                    String path = target.startsWith("/") ? target.substring(1) : base + target;
                    require(path.startsWith(excel ? "xl/worksheets/" : "ppt/slides/") && parts.containsKey(path));
                    String title = excel ? a.getValue("name") : "第 " + (pages.size() + 1) + " 页";
                    require(title != null && title.length() <= 128);
                    pages.add(new String[]{path, title});
                }
            });
            if (excel && parts.containsKey("xl/sharedStrings.xml")) parse("xl/sharedStrings.xml", new Cells(true));
            for (String[] page : pages) {
                append((out.length() == 0 ? "" : "\n\n") + "【" + page[1] + "】\n", false);
                if (excel) parse(page[0], new Cells(false));
                else paragraphs(page[0], false);
                trimBreak();
            }
        }

        void append(String value, boolean content) throws SAXException {
            // 段落结束时暂留一个换行，去掉末尾分隔符后再按 UTF-8 字节核对。
            if (value.length() > TEXT_LIMIT + 1 - out.length()) throw new SAXException(new Failure(LONG_TEXT));
            out.append(value);
            if (content && !hasText && visible(value)) hasText = true;
        }

        void gap(char c, int count) throws SAXException {
            if (count > TEXT_LIMIT - out.length()) throw new SAXException(new Failure(LONG_TEXT));
            for (int i = 0; i < count; i++) out.append(c);
        }

        void trimBreak() {
            if (out.length() > 0 && out.charAt(out.length() - 1) == '\n') out.setLength(out.length() - 1);
        }

        void paragraphs(String path, boolean word) throws IOException, SAXException {
            parse(path, new Xml(word ? "document" : "sld", word ? "wordprocessingml" : "presentationml") {
                boolean body = !word;
                @Override void start(String tag, Attributes a) throws SAXException {
                    if (word && tag.equals("body") && depth == 2) body = true;
                    if (!body) return;
                    if (tag.equals("tab") && tag(1).equals("r")) append("\t", false);
                    if (tag.equals("br") || tag.equals("cr")) append("\n", false);
                }
                @Override public void characters(char[] ch, int start, int length) throws SAXException {
                    if (body && tag(0).equals("t") && (tag(1).equals("r") || !word && tag(1).equals("fld")))
                        append(new String(ch, start, length), true);
                }
                @Override void end(String tag) throws SAXException {
                    if (!body) return;
                    if (tag.equals("p")) append("\n", false);
                    if (tag.equals("tc")) { trimBreak(); append("\t", false); }
                    if (tag.equals("tr")) {
                        if (out.length() > 0 && out.charAt(out.length() - 1) == '\t') out.setLength(out.length() - 1);
                        append("\n", false);
                    }
                    if (word && tag.equals("body")) body = false;
                }
            });
        }

        private final class Cells extends Xml {
            final boolean strings;
            final StringBuilder value = new StringBuilder();
            int row, column;
            String type;

            Cells(boolean strings) {
                super(strings ? "sst" : "worksheet", "spreadsheetml");
                this.strings = strings;
            }

            @Override void start(String tag, Attributes a) throws SAXException {
                if (strings) {
                    if (tag.equals("si")) {
                        require(depth == 2 && tag(1).equals("sst"));
                        value.setLength(0);
                    }
                } else if (tag.equals("row")) {
                    require(tag(1).equals("sheetData"));
                    String ref = a.getValue("r");
                    int next = ref == null ? row + 1 : Integer.parseInt(ref);
                    require(next > row && next <= 1048576);
                    gap('\n', next - Math.max(1, row));
                    row = next;
                    column = 0;
                } else if (tag.equals("c")) {
                    require(tag(1).equals("row"));
                    String ref = a.getValue("r");
                    int next = ref == null ? column + 1 : column(ref);
                    require(next > column && next <= 16384);
                    gap('\t', next - Math.max(1, column));
                    column = next;
                    type = a.getValue("t");
                    value.setLength(0);
                }
            }

            int column(String ref) throws SAXException {
                int i = 0, n = 0;
                while (i < ref.length() && i < 3 && ref.charAt(i) >= 'A' && ref.charAt(i) <= 'Z')
                    n = n * 26 + ref.charAt(i++) - 'A' + 1;
                require(n > 0 && Integer.toString(row).equals(ref.substring(i)));
                return n;
            }

            @Override public void characters(char[] ch, int start, int length) throws SAXException {
                String container = strings ? "si" : "is";
                boolean rich = tag(0).equals("t") && (tag(1).equals(container) || tag(1).equals("r") && tag(2).equals(container));
                if (rich || !strings && tag(0).equals("v") && tag(1).equals("c")) {
                    if (length > TEXT_LIMIT - value.length()) throw new SAXException(new Failure(LONG_TEXT));
                    value.append(ch, start, length);
                }
            }

            @Override void end(String tag) throws SAXException {
                if (strings && tag.equals("si")) shared.add(value.toString());
                if (strings || !tag.equals("c")) return;
                // 只取现成的单元格值，不读取公式体或计算公式。
                String text = value.toString();
                if ("s".equals(type)) {
                    int index = Integer.parseInt(text.trim());
                    require(index >= 0 && index < shared.size());
                    text = shared.get(index);
                } else if ("b".equals(type) && !text.isEmpty()) {
                    require(text.equals("1") || text.equals("0"));
                    text = text.equals("1") ? "TRUE" : "FALSE";
                }
                append(text, true);
            }
        }
    }
}
