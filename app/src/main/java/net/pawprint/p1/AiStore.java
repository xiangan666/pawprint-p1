package net.pawprint.p1;

import android.content.Context;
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
            if (file.getBaseFile().exists()) throw absent;
            return null;
        }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, encrypted, 0, IV_SIZE));
        return cipher.doFinal(encrypted, IV_SIZE, encrypted.length - IV_SIZE);
    }

    static synchronized AiProfiles load(Context context) throws IOException, GeneralSecurityException {
        byte[] data = decrypt(context);
        if (data == null) return AiProfiles.empty();
        try { return AiProfiles.read(data); }
        finally { Arrays.fill(data, (byte) 0); }
    }

    /** Only the first-upgrade task may enter the legacy decoder. Never clear unreadable settings here. */
    static synchronized void migrate(Context context) throws IOException, GeneralSecurityException {
        byte[] data = decrypt(context);
        if (data == null) return;
        AiProfiles converted;
        try { converted = AiProfiles.readForUpgrade(data); }
        finally { Arrays.fill(data, (byte) 0); }
        if (converted != null) save(context, converted);
    }

    static synchronized void save(Context context, AiProfiles profiles) throws IOException, GeneralSecurityException {
        if (profiles.isEmpty()) { clear(context); return; }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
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
        if (!profiles.sameAs(load(context))) throw new IOException();
    }

    static synchronized void clear(Context context) throws IOException, GeneralSecurityException {
        AtomicFile file = file(context);
        file.delete();
        KeyStore store = store();
        if (store.containsAlias(ALIAS)) store.deleteEntry(ALIAS);
        if (file.getBaseFile().exists() || store.containsAlias(ALIAS)) throw new IOException();
    }
}
