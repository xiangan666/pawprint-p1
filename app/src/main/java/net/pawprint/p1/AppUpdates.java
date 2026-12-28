package net.pawprint.p1;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import java.io.File;
import java.io.IOException;
import java.net.SocketTimeoutException;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Only a native release object can start a transfer. The page sends request IDs, not URLs or paths. */
final class AppUpdates {
    interface Events { void send(String type, Object... fields); }
    static final int SOURCES = 300;
    private final Activity activity;
    private final Events events;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private TagUpdates.Release offer;
    private long checkId;
    private int generation;
    private boolean checking;
    boolean foreground;
    private volatile Transfer active;
    private Transfer permission;

    private static final class Transfer {
        final long id;
        final TagUpdates.Release release;
        File ready;
        Transfer(long id, TagUpdates.Release release) { this.id = id; this.release = release; }
    }

    AppUpdates(Activity activity, Events events) { this.activity = activity; this.events = events; }

    void reset() {
        generation++;
        checking = false;
        offer = null;
        permission = null;
        if (active != null) cancel(active.id);
        io.execute(() -> {
            // A grant may be read by the installer after this Activity has been destroyed.
            File[] files = UpdateFileProvider.directory(activity).listFiles();
            long cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000L;
            if (files != null) for (File f : files) if (f.lastModified() < cutoff) f.delete();
        });
    }

    void close() {
        generation++;
        if (active != null) cancel(active.id);
        io.shutdownNow();
    }

    String releasePage() {
        return TagUpdates.REPO + "/releases" + (offer == null ? "" : "/tag/" + offer.tag);
    }

    void check(long id) {
        if (id == 0) return;
        if (checking || active != null) {
            events.send("updates", "request", id, "error", true, "message", "已有更新任务，请稍后再试");
            return;
        }
        int page = generation;
        checking = true;
        offer = null;
        checkId = id;
        io.execute(() -> {
            try {
                String current = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0).versionName;
                TagUpdates.Release r = TagUpdates.latestRelease();
                boolean newer = r != null && TagUpdates.compare(r.tag, current) > 0;
                activity.runOnUiThread(() -> {
                    if (page != generation) return;
                    checking = false;
                    if (newer) offer = r;
                    String message = r == null ? "暂未找到正式版" : newer ? "发现新版本 " + r.tag : "当前已是最新版本";
                    events.send("updates", "request", id, "current", current, "message", message, "newer", newer,
                            "tag", newer ? r.tag : "", "name", newer ? r.name : "", "body", newer ? r.body : "",
                            "publishedAt", newer ? r.publishedAt : "", "size", newer ? r.assetSize : 0,
                            "available", newer && r.hasAsset());
                });
            } catch (IOException | PackageManager.NameNotFoundException | RuntimeException e) {
                activity.runOnUiThread(() -> {
                    if (page != generation) return;
                    checking = false;
                    events.send("updates", "request", id, "error", true, "message", "无法读取 GitHub 正式版，请检查网络或稍后重试");
                });
            }
        });
    }

    private void state(long id, String phase, String message, int percent) {
        events.send("updateProgress", "request", id, "phase", phase, "message", message, "percent", percent);
    }

    void download(long id, long check) {
        if (id == 0 || (active != null && active.id == id)) return;
        if (!foreground || active != null || checkId != check || offer == null || !offer.hasAsset()) {
            state(id, "error", "更新信息已失效，请重新检查更新", 0);
            return;
        }
        Transfer task = new Transfer(id, offer);
        active = task;
        io.execute(() -> fetch(task));
    }

    private void fetch(Transfer task) {
        File file = null;
        try {
            File dir = UpdateFileProvider.directory(activity);
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException();
            file = UpdateDownload.fetch(task.release, dir, () -> active != task, percent -> activity.runOnUiThread(() -> {
                if (active == task) state(task.id, "downloading", "正在下载", percent);
            }));
            if (active != task) return;
            activity.runOnUiThread(() -> {
                if (active == task) state(task.id, "verifying", "SHA-256 已通过，正在核对包名、版本和签名…", 100);
            });
            // Android may require a .apk extension to parse an archive. Never grant access to staging names.
            File staging = new File(dir, "checking-" + UUID.randomUUID() + ".apk");
            if (!file.renameTo(staging)) throw new IOException();
            file = staging;
            verify(file, task.release.tag);
            if (active != task) return;
            File apk = new File(dir, "verified-" + UUID.randomUUID() + ".apk");
            if (!file.renameTo(apk)) throw new IOException();
            file = null;
            activity.runOnUiThread(() -> {
                if (active != task) { apk.delete(); return; }
                task.ready = apk;
                if (foreground) install(task.id);
                else state(task.id, "ready", "校验通过，请回到应用后继续安装", 100);
            });
        } catch (IOException | PackageManager.NameNotFoundException | RuntimeException e) {
            String message = e instanceof ApkIdentity.Rejected || e instanceof UpdateDownload.Failure ? e.getMessage() :
                    e instanceof SocketTimeoutException ? "下载超时，请重试" : "更新失败，请检查网络、存储空间或改用浏览器";
            activity.runOnUiThread(() -> {
                if (active == task) { cancel(task.id); state(task.id, "error", message, 0); }
            });
        } finally {
            if (file != null) file.delete();
        }
    }

    @SuppressWarnings("deprecation")
    private static ApkIdentity identity(PackageInfo info) {
        if (info == null) return null;
        boolean modern = Build.VERSION.SDK_INT >= 28;
        Signature[] signatures = modern ? (info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners()) : info.signatures;
        byte[] signer = signatures != null && signatures.length == 1 ? signatures[0].toByteArray() : null;
        return new ApkIdentity(info.packageName, info.versionName, modern ? info.getLongVersionCode() : info.versionCode, signer);
    }

    @SuppressWarnings("deprecation")
    private void verify(File file, String tag) throws PackageManager.NameNotFoundException, ApkIdentity.Rejected {
        PackageManager pm = activity.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        ApkIdentity installed = identity(pm.getPackageInfo(activity.getPackageName(), flags));
        installed.verifyUpgrade(tag, identity(pm.getPackageArchiveInfo(file.getAbsolutePath(), flags)));
    }

    void cancel(long id) {
        Transfer task = active;
        if (task == null || task.id != id) return;
        active = null;
        permission = null;
        if (task.ready != null) task.ready.delete();
    }

    void install(long id) {
        Transfer task = active;
        if (task == null || task.id != id || task.ready == null || permission != null) return;
        if (!foreground) { state(id, "ready", "请回到应用后继续安装", 100); return; }
        try {
            if (!task.ready.isFile() || task.ready.length() != task.release.assetSize) {
                cancel(id);
                state(id, "error", "安装包缓存已失效，请重新下载", 0);
                return;
            }
            if (!activity.getPackageManager().canRequestPackageInstalls()) {
                permission = task;
                state(id, "permission", "请允许爪印工坊安装未知应用，返回后点「继续安装」", 100);
                activity.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + activity.getPackageName())), SOURCES);
                return;
            }
            Intent intent = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(UpdateFileProvider.uri(task.ready), UpdateFileProvider.MIME)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(intent);
            active = null;
            state(id, "handedOff", "校验通过，已交给系统安装器。请在系统界面确认安装。", 100);
        } catch (RuntimeException failure) {
            cancel(id);
            state(id, "error", "系统未能打开授权页或安装器，请改用浏览器更新", 0);
        }
    }

    void permissionReturned() {
        Transfer task = permission;
        permission = null;
        if (task == null || task != active) return;
        try {
            if (activity.getPackageManager().canRequestPackageInstalls()) {
                state(task.id, "ready", "已允许安装，点「继续安装」打开系统安装器", 100);
                return;
            }
        } catch (RuntimeException ignored) { }
        cancel(task.id);
        state(task.id, "error", "未获得安装权限，已清除安装包。可重试或使用浏览器。", 0);
    }
}
