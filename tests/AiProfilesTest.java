package net.pawprint.p1;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.ProviderException;
import java.util.Arrays;
import java.util.Collections;
import java.util.Map;
import java.util.UUID;

import static net.pawprint.p1.AiRelay.Protocol.CHAT;
import static net.pawprint.p1.AiRelay.Protocol.MESSAGES;
import static net.pawprint.p1.AiRelay.Protocol.RESPONSES;

/** Offline fixtures only. No Android, disk, keystore, network or real credentials. */
public final class AiProfilesTest {
    private static final String LOCAL = "https://localhost/v1";
    private static final String A = "offline-alpha!", B = "offline-beta!", SEARCH = "offline-search!";
    private static int checks;
    private interface Action { void run() throws IOException; }

    private static void check(boolean ok) {
        if (!ok) throw new AssertionError("check " + (checks + 1));
        checks++;
    }

    private static void reject(Action action) {
        try { action.run(); }
        catch (IOException expected) {
            String message = String.valueOf(expected.getMessage());
            check(!message.contains(A) && !message.contains(B) && !message.contains(SEARCH));
            return;
        }
        throw new AssertionError("accepted invalid data at check " + (checks + 1));
    }

    private static String fill(char c, int size) {
        char[] chars = new char[size];
        Arrays.fill(chars, c);
        return new String(chars);
    }

    private static AiRelay.Config chat() throws IOException {
        return new AiRelay.Config(LOCAL, "alpha", A, null);
    }

    private static AiRelay.Config responses() throws IOException {
        String metadata = "{\"data\":[{\"id\":\"beta\",\"context_length\":65536,\"max_output_tokens\":8192,"
                + "\"reasoning\":{\"levels\":[\"low\",\"high\"],\"default\":\"high\"}}]}";
        Map<String, AiModel> models = AiModel.parse(new AiRelay.Json(metadata).parse(), B, RESPONSES);
        return new AiRelay.Config(LOCAL, RESPONSES, "beta", B, null, models.get("beta"), 45000, 6000, "low", 0);
    }

    private static AiRelay.Config messages() throws IOException {
        return new AiRelay.Config(LOCAL, MESSAGES, "gamma", "offline-gamma!", null, AiModel.DEFAULT,
                63999, 7999, "", 1536);
    }

    private static AiProfiles roundTrip(AiProfiles before) throws IOException {
        byte[] encoded = before.encode();
        AiProfiles after = AiProfiles.read(encoded);
        check(before.sameAs(after) && after.sameAs(before));
        check(Arrays.equals(encoded, after.encode()));
        check(AiProfiles.readForUpgrade(encoded) == null); // already migrated, no writes
        return after;
    }

    private static void editAndCancel() throws IOException {
        AiProfiles empty = roundTrip(AiProfiles.empty());
        check(empty.isEmpty() && empty.activeId.isEmpty() && empty.current() == null && empty.active() == null);
        reject(() -> empty.select(""));
        reject(() -> empty.select(null));
        reject(() -> empty.remove("missing"));
        AiProfiles first = empty.put("", "  常用  ", chat());
        check(first.active().name.equals("常用") && first.searchKey.isEmpty());
        check(empty.isEmpty() && !first.isEmpty());
        AiProfiles second = first.put("", "工作", responses());
        AiProfiles all = roundTrip(second.put("", "写作", messages()).withSearchKey(SEARCH));
        check(all.current().sameAs(messages()) && all.entries.size() == 3);
        check(first.current().sameAs(chat()) && second.current().sameAs(responses()));
        for (AiProfiles.Entry entry : all.entries) {
            check(UUID.fromString(entry.id).version() == 4);
            AiProfiles picked = roundTrip(all.select(entry.id));
            check(picked.activeId.equals(entry.id) && picked.current().sameAs(entry.config));
            check(picked.searchKey.equals(SEARCH) && picked.select(entry.id) == picked);
        }
        check(!all.activeId.equals(first.activeId) && !first.activeId.equals(second.activeId));
        check(!first.activeId.equals(empty.put("", "常用", chat()).activeId));
        AiProfiles renamed = roundTrip(all.put(second.activeId, "新名称", responses()));
        check(renamed.activeId.equals(second.activeId) && renamed.entries.get(1).name.equals("新名称"));
        check(renamed.current().hints.efforts.equals(Arrays.asList("low", "high")));
        check(renamed.current().effort.equals("low") && renamed.current().hints.defaultEffort.equals("high"));
        check(renamed.current().context == 45000 && renamed.current().output == 6000);
        check(renamed.entries.get(2).config.budget == 1536);
        check(!renamed.sameAs(all) && !all.sameAs(all.select(first.activeId)));
        check(!all.sameAs(all.withSearchKey("")) && !all.sameAs(null));
        AiProfiles removed = roundTrip(renamed.remove(first.activeId));
        check(removed.activeId.equals(second.activeId) && removed.entries.size() == 2);
        reject(() -> removed.select(first.activeId));
        reject(() -> removed.put(first.activeId, "误覆盖", chat()));
        AiProfiles only = removed.remove(second.activeId);
        check(only.current().sameAs(messages()) && only.activeId.equals(all.activeId));
        AiProfiles none = roundTrip(only.remove(only.activeId));
        check(none.current() == null && !none.isEmpty() && none.searchKey.equals(SEARCH));
        check(none.withSearchKey("").isEmpty());
        check(all.active().name.equals("写作") && all.entries.get(1).name.equals("工作")); // discarded edit
        try { all.entries.clear(); throw new AssertionError("mutable list"); }
        catch (UnsupportedOperationException expected) { check(all.entries.size() == 3); }
    }

    private static void isolateCredentials() throws IOException {
        AiRelay.Config saved = chat();
        AiProfiles one = AiProfiles.empty().put("", "本机", saved);
        check(one.searchKey.isEmpty());
        reject(() -> new AiRelay.Config("", "alpha", A, null));
        reject(() -> new AiRelay.Config(LOCAL, "alpha", "", null)); // even if the address matches another profile
        check(new AiRelay.Config(LOCAL, "new", "", saved).key.equals(A));
        reject(() -> new AiRelay.Config("https://localhost:9443", "alpha", "", saved));
        reject(() -> new AiRelay.Config(LOCAL, RESPONSES, "alpha", "", saved, AiModel.DEFAULT, 8192, 2048, "", 0));
        AiProfiles both = one.put("", "备用", new AiRelay.Config(LOCAL, "alpha", B, null));
        check(both.current().key.equals(B) && both.select(one.activeId).current().key.equals(A));
        AiProfiles search = roundTrip(both.withSearchKey(SEARCH));
        check(search.withSearchKey("").sameAs(both));
        check(one.current().key.equals(A) && both.searchKey.isEmpty());
        check(roundTrip(AiProfiles.empty().withSearchKey(SEARCH)).current() == null);
        reject(() -> search.put("", "新配置" + SEARCH, chat()));
        reject(() -> search.put("", "新配置" + B, chat()));
        reject(() -> search.put(one.activeId, A, new AiRelay.Config(LOCAL, "alpha", B, null)));
        reject(() -> search.put("", "新配置", new AiRelay.Config(LOCAL, "model-" + A, B, null)));
        reject(() -> search.put("", "新配置", new AiRelay.Config(LOCAL, "model-" + SEARCH, B, null)));
        reject(() -> search.withSearchKey("alpha")); // never expose a new secret in earlier metadata
        reject(() -> search.withSearchKey("localhost"));
        for (String key : new String[]{null, " ", "x y", "**\n", "\u0000", "中文", fill('!', 4097)})
            reject(() -> search.withSearchKey(key));
        check(roundTrip(search.withSearchKey(fill('!', 4096))).searchKey.length() == 4096);
    }

    private static void limits() throws IOException {
        AiProfiles start = AiProfiles.empty().put("", "Office", chat());
        for (String bad : new String[]{null, "", "  ", "　", "a\nb", "x\u202ey", "x\u0000y", "\ud800", "office", " OFFICE ",
                fill('名', AiProfiles.MAX_NAME + 1)}) reject(() -> start.put("", bad, chat()));
        check(roundTrip(start.put("", fill('名', AiProfiles.MAX_NAME), chat())).entries.size() == 2);
        reject(() -> start.put("", "空配置", null));
        reject(() -> start.put(null, "无效标识", chat()));
        AiProfiles full = AiProfiles.empty();
        AiRelay.Config config = new AiRelay.Config(LOCAL, fill('猫', 256), fill('!', 4096), null);
        for (int i = 0; i < AiProfiles.MAX_ENTRIES; i++) full = full.put("", "供应商" + i, config);
        AiProfiles max = roundTrip(full.withSearchKey(fill('#', 4096)));
        check(max.entries.size() == AiProfiles.MAX_ENTRIES && max.encode().length <= AiProfiles.MAX_BYTES);
        reject(() -> max.put("", "超额", chat()));
        check(max.put(max.activeId, "改名", config).activeId.equals(max.activeId));
        check(max.remove(max.activeId).put("", "新配置", chat()).entries.size() == AiProfiles.MAX_ENTRIES);
    }

    private static byte[] record(int version) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (DataOutputStream out = new DataOutputStream(bytes)) {
            if (version == 3) responses().write(out);
            else {
                out.writeUTF(version == 2 ? LOCAL + "/responses" : chat().endpoint);
                out.writeUTF("alpha");
                out.writeUTF(A);
                if (version == 2) {
                    out.writeByte(2);
                    out.writeUTF(RESPONSES.name());
                    out.writeInt(8192);
                    out.writeInt(4096);
                    out.writeByte(1);
                    out.writeByte(1);
                    out.writeUTF("low");
                    out.writeUTF("low");
                    out.writeInt(0);
                    out.writeInt(6000);
                    out.writeInt(3000);
                    out.writeUTF("low");
                    out.writeInt(0);
                }
            }
        }
        return bytes.toByteArray();
    }

    private static byte[] envelope(String active, String search, String[] ids, String[] names, byte[] record) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (DataOutputStream out = new DataOutputStream(bytes)) {
            out.writeInt(0x50315046);
            out.writeByte(1);
            out.writeByte(ids.length);
            out.writeUTF(active);
            out.writeUTF(search);
            for (int i = 0; i < ids.length; i++) {
                out.writeUTF(ids[i]);
                out.writeUTF(names[i]);
                out.writeShort(record.length);
                out.write(record);
            }
        }
        return bytes.toByteArray();
    }

    private static void invalid(byte[] bytes) {
        reject(() -> AiProfiles.read(bytes));
        reject(() -> AiProfiles.readForUpgrade(bytes));
    }

    private static void upgradeOnly() throws IOException {
        for (int version = 1; version <= 3; version++) {
            byte[] single = record(version);
            reject(() -> AiProfiles.read(single)); // no routine fallback, even for standalone v3
            AiProfiles migrated = AiProfiles.readForUpgrade(single);
            check(migrated != null && migrated.activeId.equals("legacy") && migrated.entries.size() == 1);
            check(migrated.searchKey.isEmpty() && migrated.sameAs(AiProfiles.readForUpgrade(single)));
            AiProfiles current = roundTrip(migrated);
            check(current.active().name.equals("原有连接"));
            if (version == 1) check(current.current().protocol == CHAT && current.current().sameAs(chat()));
            if (version == 2) {
                check(current.current().protocol == RESPONSES && current.current().effort.equals("low"));
                check(current.current().hints.options().equals(Collections.singletonList("low")));
                check(current.current().context == 6000 && current.current().output == 3000);
            }
            if (version == 3) check(current.current().sameAs(responses()));
            byte[] nested = envelope("legacy", "", new String[]{"legacy"}, new String[]{"已升级"}, single);
            if (version < 3) invalid(nested); // an envelope never grants legacy decoding to nested entries
            else check(AiProfiles.read(nested).current().sameAs(responses()));
            invalid(Arrays.copyOf(single, single.length + 1));
        }
    }

    private static void vaultUpgrade() throws Exception {
        AiVaultUpgrade.Writer noWrite = ignored -> { throw new AssertionError("unexpected vault rewrite"); };
        check(AiVaultUpgrade.run(() -> null, noWrite));
        check(!AiVaultUpgrade.run(() -> { throw new GeneralSecurityException(); }, noWrite));
        check(!AiVaultUpgrade.run(() -> { throw new ProviderException(); }, noWrite));
        byte[] current = AiProfiles.empty().put("", "测试", chat()).encode();
        check(AiVaultUpgrade.run(() -> current, noWrite));
        check(Arrays.equals(current, new byte[current.length]));
        byte[] old = record(1);
        check(AiVaultUpgrade.run(() -> old, converted -> {
            check(Arrays.equals(old, new byte[old.length]));
            check(converted.current().sameAs(chat()));
        }));
        // 不能把存储失败、损坏的明文或写入时的密钥异常也当作可延后。
        byte[] broken = {1, 2, 3};
        try { AiVaultUpgrade.run(() -> broken, noWrite); throw new AssertionError(); }
        catch (IOException expected) { check(Arrays.equals(broken, new byte[broken.length])); }
        IOException io = new IOException();
        try { AiVaultUpgrade.run(() -> { throw io; }, noWrite); throw new AssertionError(); }
        catch (IOException expected) { check(expected == io); }
        try { AiVaultUpgrade.run(() -> record(2), ignored -> { throw io; }); throw new AssertionError(); }
        catch (IOException expected) { check(expected == io); }
        GeneralSecurityException unavailable = new GeneralSecurityException();
        try { AiVaultUpgrade.run(() -> record(3), ignored -> { throw unavailable; }); throw new AssertionError(); }
        catch (GeneralSecurityException expected) { check(expected == unavailable); }
    }

    private static void malformed() throws IOException {
        byte[] valid = AiProfiles.empty().put("", "甲", chat()).put("", "乙", responses()).withSearchKey(SEARCH).encode();
        for (int i = 0; i < valid.length; i++) invalid(Arrays.copyOf(valid, i));
        invalid(Arrays.copyOf(valid, valid.length + 1));
        invalid(new byte[AiProfiles.MAX_BYTES + 1]);
        byte[] wrong = valid.clone();
        wrong[4]++;
        invalid(wrong);
        wrong = valid.clone();
        wrong[5] = (byte) (AiProfiles.MAX_ENTRIES + 1);
        invalid(wrong);
        String id = UUID.randomUUID().toString();
        String[] one = {id}, two = {id, "legacy"}, names = {"甲", "乙"};
        byte[] record = record(3);
        invalid(envelope("", "", one, names, record));
        invalid(envelope(id, "", new String[0], names, record));
        invalid(envelope("legacy", "", one, names, record));
        invalid(envelope("foreign", "", new String[]{"foreign"}, names, record));
        invalid(envelope(id, "", new String[]{id, id}, names, record));
        invalid(envelope(id, "", two, new String[]{"A", "a"}, record));
        invalid(envelope(id, "", one, new String[]{B}, record));
        invalid(envelope(id, "bad key", one, names, record));
        invalid(envelope(id, "", one, names, new byte[0]));
        invalid(envelope(id, "", one, names, new byte[16385]));
        invalid(envelope(id, "", one, names, Arrays.copyOf(record, record.length + 1)));
    }

    public static void main(String[] args) throws Exception {
        editAndCancel();
        isolateCredentials();
        limits();
        upgradeOnly();
        vaultUpgrade();
        malformed();
        System.out.println("AiProfilesTest OK (" + checks + " checks, offline)");
    }
}
