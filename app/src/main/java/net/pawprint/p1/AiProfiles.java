package net.pawprint.p1;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;

import static net.pawprint.p1.AiRelay.Failure;

/** Immutable native settings. The bridge may project labels and IDs, never credentials. */
final class AiProfiles {
    static final int MAX_ENTRIES = 32, MAX_NAME = 40;
    private static final int MAGIC = 0x50315046, VERSION = 1; // P1PF; never a valid legacy URL length
    private static final int MAX_RECORD = 16 * 1024;
    static final int MAX_BYTES = MAX_ENTRIES * (MAX_RECORD + 256) + 8192;
    private static final Pattern ID = Pattern.compile("legacy|[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}");
    private static final Pattern NAME = Pattern.compile("[^\\p{Cc}\\p{Cf}\\p{Cs}\\p{Zl}\\p{Zp}]+");
    private static final Pattern SEARCH = Pattern.compile("[!-~]{0,4096}");

    static final class Entry {
        final String id, name;
        final AiRelay.Config config;

        private Entry(String id, String name, AiRelay.Config config) {
            this.id = id;
            this.name = name;
            this.config = config;
        }
    }

    final List<Entry> entries;
    final String activeId, searchKey;

    private AiProfiles(List<Entry> entries, String activeId, String searchKey) {
        this.entries = Collections.unmodifiableList(new ArrayList<>(entries));
        this.activeId = activeId;
        this.searchKey = searchKey;
    }

    static AiProfiles empty() { return new AiProfiles(Collections.emptyList(), "", ""); }

    boolean isEmpty() { return entries.isEmpty() && searchKey.isEmpty(); }

    private int index(String id) {
        for (int i = 0; i < entries.size(); i++) if (entries.get(i).id.equals(id)) return i;
        return -1;
    }

    Entry active() {
        int i = index(activeId);
        return i < 0 ? null : entries.get(i);
    }

    AiRelay.Config current() {
        Entry selected = active();
        return selected == null ? null : selected.config;
    }

    private int require(String id) throws Failure {
        int i = index(id);
        if (i == -1) throw new Failure("这份供应商配置已不存在，请重新选择");
        return i;
    }

    AiProfiles select(String id) throws Failure {
        require(id);
        return activeId.equals(id) ? this : new AiProfiles(entries, id, searchKey);
    }

    /** Empty ID means add. Editing preserves identity, ordering and the other providers. */
    AiProfiles put(String id, String name, AiRelay.Config config) throws Failure {
        if (config == null || name == null) throw new Failure("请填写配置名称和连接信息");
        name = name.trim();
        checkPublic(name, config.endpoint, config.model); // also guard a key being replaced now
        List<Entry> next = new ArrayList<>(entries);
        if ("".equals(id)) {
            if (entries.size() >= MAX_ENTRIES) throw new Failure("最多保存 " + MAX_ENTRIES + " 份供应商配置");
            do { id = UUID.randomUUID().toString(); } while (index(id) >= 0);
            next.add(new Entry(id, name, config));
        } else next.set(require(id), new Entry(id, name, config));
        return new AiProfiles(next, id, searchKey).checked();
    }

    AiProfiles remove(String id) throws Failure {
        List<Entry> next = new ArrayList<>(entries);
        next.remove(require(id));
        String active = activeId.equals(id) ? (next.isEmpty() ? "" : next.get(0).id) : activeId;
        return new AiProfiles(next, active, searchKey);
    }

    AiProfiles withSearchKey(String key) throws Failure {
        if (key == null || !SEARCH.matcher(key).matches())
            throw new Failure("请输入有效的搜索密钥，不含空格或换行，最长 4096 个字符");
        if (key.equals(searchKey)) return this;
        return new AiProfiles(entries, activeId, key).checked();
    }

    void checkPublic(String... values) throws Failure {
        for (String value : values) {
            if (!searchKey.isEmpty() && value.contains(searchKey)) throw exposed();
            for (Entry entry : entries) if (value.contains(entry.config.key)) throw exposed();
        }
    }

    private static Failure exposed() { return new Failure("请勿把密钥填入配置名称、地址或模型 ID"); }

    private AiProfiles checked() throws Failure {
        if (entries.size() > MAX_ENTRIES || !(entries.isEmpty() ? activeId.isEmpty() : index(activeId) >= 0)
                || !SEARCH.matcher(searchKey).matches()) throw new Failure("配置格式无效");
        for (int i = 0; i < entries.size(); i++) {
            Entry entry = entries.get(i);
            if (!ID.matcher(entry.id).matches() || index(entry.id) != i) throw new Failure("配置标识无效");
            String name = entry.name;
            if (name.length() > MAX_NAME || !name.equals(name.trim()) || !NAME.matcher(name).matches()
                    || name.matches("\\p{Zs}+"))
                throw new Failure("请填写 1 至 " + MAX_NAME + " 个字符的配置名称，不含换行或隐藏字符");
            for (int j = 0; j < i; j++) if (entries.get(j).name.equalsIgnoreCase(name))
                throw new Failure("配置名称已使用，请换一个名称");
            checkPublic(name, entry.config.endpoint, entry.config.model);
        }
        return this;
    }

    boolean sameAs(AiProfiles other) {
        if (other == null || !activeId.equals(other.activeId) || !searchKey.equals(other.searchKey)
                || entries.size() != other.entries.size()) return false;
        for (int i = 0; i < entries.size(); i++) {
            Entry a = entries.get(i), b = other.entries.get(i);
            if (!a.id.equals(b.id) || !a.name.equals(b.name) || !a.config.sameAs(b.config)) return false;
        }
        return true;
    }

    private static final class Plain extends ByteArrayOutputStream {
        Plain(int size) { super(size); }
        @Override public void close() { Arrays.fill(buf, (byte) 0); }
    }

    /** The caller wipes the returned plaintext after encryption. Each Config is a bounded EOF-delimited record. */
    byte[] encode() throws IOException {
        Plain plain = new Plain(8192 + entries.size() * (MAX_RECORD + 256));
        try (DataOutputStream out = new DataOutputStream(plain)) {
            out.writeInt(MAGIC);
            out.writeByte(VERSION);
            out.writeByte(entries.size());
            out.writeUTF(activeId);
            out.writeUTF(searchKey);
            for (Entry entry : entries) {
                out.writeUTF(entry.id);
                out.writeUTF(entry.name);
                Plain record = new Plain(MAX_RECORD);
                try (DataOutputStream config = new DataOutputStream(record)) {
                    entry.config.write(config);
                    if (record.size() > MAX_RECORD) throw new IOException();
                    out.writeShort(record.size());
                    record.writeTo(out);
                }
            }
            if (plain.size() > MAX_BYTES) throw new IOException();
            return plain.toByteArray();
        }
    }

    /** Normal operation accepts only the new envelope and the current nested Config schema. */
    static AiProfiles read(byte[] data) throws IOException {
        if (data.length > MAX_BYTES) throw new IOException();
        try (DataInputStream in = new DataInputStream(new ByteArrayInputStream(data))) {
            if (in.readInt() != MAGIC || in.readUnsignedByte() != VERSION) throw new IOException();
            int count = in.readUnsignedByte();
            if (count > MAX_ENTRIES) throw new IOException();
            String active = in.readUTF(), search = in.readUTF();
            List<Entry> entries = new ArrayList<>(count);
            for (int i = 0; i < count; i++) {
                String id = in.readUTF(), name = in.readUTF();
                int length = in.readUnsignedShort(), remaining = in.available();
                if (length == 0 || length > MAX_RECORD || length > remaining) throw new IOException();
                ByteArrayInputStream record = new ByteArrayInputStream(data, data.length - remaining, length);
                entries.add(new Entry(id, name, AiRelay.Config.readCurrent(new DataInputStream(record))));
                if (in.skipBytes(length) != length) throw new IOException();
            }
            if (in.read() != -1) throw new IOException();
            return new AiProfiles(entries, active, search).checked();
        }
    }

    /** Upgrade gate only. Null means a valid new vault already exists; do not rewrite it. */
    static AiProfiles readForUpgrade(byte[] data) throws IOException {
        if (data.length >= 4 && ByteBuffer.wrap(data).getInt() == MAGIC) {
            read(data);
            return null;
        }
        if (data.length > MAX_RECORD) throw new IOException();
        try (DataInputStream in = new DataInputStream(new ByteArrayInputStream(data))) {
            Entry original = new Entry("legacy", "原有连接", AiRelay.Config.read(in));
            return new AiProfiles(Collections.singletonList(original), original.id, "").checked();
        }
    }
}
