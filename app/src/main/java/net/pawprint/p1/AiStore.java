package net.pawprint.p1;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;

import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Private, non-backed-up vault. All connections, the selection and the search credential are authenticated together. */
final class AiStore {
    static final String PENDING = "aiUpgradePending";
    private static final String ALIAS = "net.pawprint.p1.ai.v1", PROVIDER = "AndroidKeyStore";
    private static final int IV_SIZE = 12;

    private AiStore() { }

    static boolean exists(Context context) {
        try {
            File f = file(context).getBaseFile();return f.exists() || new File(f.getPath()+".bak").exists();
        } catch (IOException e) { return true; }
    }

    private static AtomicFile file(Context context) throws IOException {
        File dir = context.getNoBackupFilesDir();
        if (dir == null) throw new IOException();
        return new AtomicFile(new File(dir, "ai-relay-v1.bin"));
    }

    private static KeyStore store() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(PROVIDER);
        store.load(null);
        return store;
    }

    private static SecretKey key(boolean create) throws GeneralSecurityException, IOException {
        KeyStore store = store();
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        if (!create) throw new GeneralSecurityException();
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER);
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    private static byte[] decrypt(Context context) throws IOException, GeneralSecurityException {
        AtomicFile file = file(context);
        byte[] encrypted;
        try (FileInputStream stream = file.openRead(); DataInputStream in = new DataInputStream(stream)) {
            long size = stream.getChannel().size();
            if (size < IV_SIZE + 16 || size > IV_SIZE + 16 + AiProfiles.MAX_BYTES) throw new IOException();
            encrypted = new byte[(int) size];
            in.readFully(encrypted);
            if (in.read() != -1) throw new IOException();
        } catch (FileNotFoundException absent) {
            if (exists(context)) throw absent;
            return null;
        }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, encrypted, 0, IV_SIZE));
        return cipher.doFinal(encrypted, IV_SIZE, encrypted.length - IV_SIZE);
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(MainActivity.PREFERENCES, Context.MODE_PRIVATE);
    }

    private static void resolved(SharedPreferences prefs) throws IOException {
        if (prefs.getBoolean(PENDING, false) && !prefs.edit().remove(PENDING).commit()) {
            prefs.edit().putBoolean(PENDING, true).commit();
            throw new IOException();
        }
    }

    // 普通读取、切换或发送不触发旧格式迁移，也不能把待恢复误判为空配置。
    static synchronized AiProfiles load(Context context) throws IOException, GeneralSecurityException {
        if (preferences(context).getBoolean(PENDING, false)) throw new GeneralSecurityException();
        return readCurrent(context);
    }

    static synchronized AiProfiles openSettings(Context context) throws IOException, GeneralSecurityException {
        SharedPreferences prefs = preferences(context);
        if (!prefs.getBoolean(PENDING, false)) return readCurrent(context);
        if (!exists(context) || !migrate(context)) throw new GeneralSecurityException();
        AiProfiles saved = readCurrent(context);
        resolved(prefs);
        return saved;
    }

    private static AiProfiles readCurrent(Context context) throws IOException, GeneralSecurityException {
        byte[] data = decrypt(context);
        if (data == null) return AiProfiles.empty();
        try { return AiProfiles.read(data); }
        finally { Arrays.fill(data, (byte) 0); }
    }

    /** 版本迁移或用户从供应商管理重试，不能为旧密文创建替代密钥。 */
    static synchronized boolean migrate(Context context) throws IOException, GeneralSecurityException {
        return AiVaultUpgrade.run(() -> decrypt(context), converted -> write(context, converted, false));
    }

    static synchronized void save(Context context, AiProfiles profiles) throws IOException, GeneralSecurityException {
        SharedPreferences prefs = preferences(context);
        if (profiles.isEmpty()) { clear(context); resolved(prefs); return; }
        if (prefs.getBoolean(PENDING, false)) throw new GeneralSecurityException();
        write(context, profiles, true);
    }

    private static void write(Context context, AiProfiles profiles, boolean create) throws IOException, GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(create));
        byte[] iv = cipher.getIV();
        if (iv == null || iv.length != IV_SIZE) throw new GeneralSecurityException();
        byte[] bytes = profiles.encode();
        byte[] encrypted;
        try { encrypted = cipher.doFinal(bytes); }
        finally { Arrays.fill(bytes, (byte) 0); }
        AtomicFile file = file(context);
        FileOutputStream out = file.startWrite();
        try {
            out.write(iv);
            out.write(encrypted);
            file.finishWrite(out);
        } catch (IOException | RuntimeException failure) {
            file.failWrite(out);
            throw failure;
        }
        // AtomicFile can report a failed rename only in the system log on some API levels.
        if (!profiles.sameAs(readCurrent(context))) throw new IOException();
    }

    private static void clear(Context context) throws IOException, GeneralSecurityException {
        AtomicFile file = file(context);
        KeyStore store = store();
        file.delete();
        if (exists(context)) throw new IOException();
        if (store.containsAlias(ALIAS)) store.deleteEntry(ALIAS);
        if (file.getBaseFile().exists() || store.containsAlias(ALIAS)) throw new IOException();
    }
}
