package net.pawprint.p1;

public final class ApkIdentityTest {
    private static final String APP = "net.pawprint.p1";
    private static final byte[] CERT = {2, 3, 4};
    private static final ApkIdentity CURRENT = new ApkIdentity(APP, "1.3.0", 9, CERT);

    private static void reject(String tag, ApkIdentity apk) throws Exception {
        try { CURRENT.verifyUpgrade(tag, apk); throw new AssertionError("accepted invalid upgrade"); }
        catch (ApkIdentity.Rejected expected) { }
    }

    public static void main(String[] args) throws Exception {
        String tag = "v1.10.0";
        CURRENT.verifyUpgrade(tag, new ApkIdentity(APP, "1.10.0", 10, CERT.clone()));
        reject(tag, null);
        reject(tag, new ApkIdentity("other", "1.10.0", 10, CERT));
        reject(tag, new ApkIdentity(APP, "1.10.1", 10, CERT));
        reject(tag, new ApkIdentity(APP, "1.10.0", 9, CERT));
        reject(tag, new ApkIdentity(APP, "1.10.0", 8, CERT));
        reject("v1.2.0", new ApkIdentity(APP, "1.2.0", 10, CERT));
        reject(tag, new ApkIdentity(APP, "1.10.0", 10, null));
        reject(tag, new ApkIdentity(APP, "1.10.0", 10, new byte[]{2, 3, 5}));
        System.out.println("APK upgrade identity: package, version name/code and current certificate: OK");
    }
}
