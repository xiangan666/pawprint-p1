package net.pawprint.p1;

import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.ProviderException;
import java.util.Arrays;

/** 仅在读密文时设备密钥不可用，才可保留原件、延后此项；写入或校验失败仍中止提交。 */
final class AiVaultUpgrade {
    private AiVaultUpgrade() { }

    interface Reader { byte[] decrypt() throws IOException, GeneralSecurityException; }
    interface Writer { void save(AiProfiles converted) throws IOException, GeneralSecurityException; }

    static boolean run(Reader reader, Writer writer) throws IOException, GeneralSecurityException {
        final byte[] data;
        try { data = reader.decrypt(); }
        catch (GeneralSecurityException | ProviderException unavailable) { return false; }
        if (data == null) return true;
        AiProfiles converted;
        try { converted = AiProfiles.readForUpgrade(data); }
        finally { Arrays.fill(data, (byte) 0); }
        if (converted != null) writer.save(converted);
        return true;
    }
}
