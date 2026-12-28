package net.pawprint.p1;

import java.io.IOException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** Keep the comparison independent of Android, including the API 26/27 signer fallback. */
final class ApkIdentity {
    final String name, version;
    final long code;
    final byte[] signer;

    ApkIdentity(String name, String version, long code, byte[] certificate) {
        this.name = name;
        this.version = version;
        this.code = code;
        try {
            signer = certificate == null || certificate.length == 0 ? null :
                    MessageDigest.getInstance("SHA-256").digest(certificate);
        } catch (NoSuchAlgorithmException e) { throw new AssertionError(e); }
    }

    static final class Rejected extends IOException {
        Rejected(String reason) { super(reason); }
    }

    void verifyUpgrade(String tag, ApkIdentity next) throws Rejected {
        if (next == null) throw new Rejected("安装包损坏或无法解析");
        if (!"net.pawprint.p1".equals(name) || !name.equals(next.name)) throw new Rejected("安装包的应用包名不符");
        if (!TagUpdates.valid(version) || !TagUpdates.valid(next.version) || !("v" + next.version).equals(tag)
                || TagUpdates.compare(tag, version) <= 0 || next.code <= code)
            throw new Rejected("安装包版本不符或并非升级版本");
        if (signer == null || next.signer == null || !MessageDigest.isEqual(signer, next.signer))
            throw new Rejected("安装包签名与当前应用不一致或无法验证");
    }
}
