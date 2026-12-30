package net.pawprint.p1;

import android.app.Activity;
import android.content.ClipData;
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

    private final java.util.function.Consumer<String> log;
    AppUpdates(Activity activity, Events events, java.util.function.Consumer<String> log) { this.activity = activity; this.events = events;this.log=log; }

    void reset() {
        generation++;
        checking = false;
        offer = null;
        permission = null;
        if (active != null) cancel(active.id);
        io.execute(() -> UpdateFileProvider.files(activity).prune());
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
        log.accept("[更新] CHECK #"+id);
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
                log.accept("[更新] ERROR CHECK #"+id+" "+MaintenanceLog.fault(e));
                activity.runOnUiThread(() -> {
                    if (page != generation) return;
                    checking = false;
                    events.send("updates", "request", id, "error", true, "message", "无法读取 GitHub 正式版，请检查网络或稍后重试");
                });
            }
        });
    }

    private void state(long id, String phase, String message, int percent) {
        if (!phase.equals("downloading") || percent%25==0) log.accept("[更新] #"+id+" "+phase+" "+percent+"%");
        events.send("updateProgress", "request", id, "phase", phase, "message", message, "percent", percent);
    }

    void download(long id, long check) {
        if (id == 0 || (active != null && active.id == id)) return;
        if (!foreground || active != null || checkId != check || offer == null || !offer.hasAsset()) {
            state(id, "error", "更新信息已失效，请重新检查更新", 0);
            return;
        }
        Transfer task = new Transfer(id, offer);
        log.accept("[更新] DOWNLOAD #"+id+" bytes="+offer.assetSize);
        active = task;
        io.execute(() -> fetch(task));
    }

    private void fetch(Transfer task) {
        File file = null;
        try {
            UpdateFiles files = UpdateFileProvider.files(activity);
            File dir = files.downloadDirectory();
            file = UpdateDownload.fetch(task.release, dir, () -> active != task, percent -> activity.runOnUiThread(() -> {
                if (active == task) state(task.id, "downloading", "正在下载", percent);
            }));
            if (active != task) return;
            activity.runOnUiThread(() -> {
                if (active == task) state(task.id, "verifying", "SHA-256 已通过，正在核对包名、版本和签名…", 100);
            });
            // UpdateDownload creates a private pawprint-*.apk; staging names are never grantable.
            verify(file, task.release.tag);
            if (active != task) return;
            File apk = files.publishVerified(file, task.release.assetSize);
            log.accept("[更新] VERIFIED #"+task.id+" 包名、签名、版本及摘要通过");
            file = null;
            activity.runOnUiThread(() -> {
                if (active != task) { apk.delete(); return; }
                task.ready = apk;
                if (foreground) install(task.id);
                else state(task.id, "ready", "校验通过，请回到应用后继续安装", 100);
            });
        } catch (IOException | PackageManager.NameNotFoundException | RuntimeException e) {
            log.accept("[更新] ERROR FETCH #"+task.id+" "+MaintenanceLog.fault(e));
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
        log.accept("[更新] END #"+id+" 取消或清理");
        active = null;
        permission = null;
        if (task.ready != null) task.ready.delete();
    }

    void install(long id) {
        Transfer task = active;
        if (task == null || task.id != id || task.ready == null || permission != null) return;
        if (!foreground) { state(id, "ready", "请回到应用后继续安装", 100); return; }
        try {
            Uri uri = UpdateFileProvider.checkedUri(activity, task.ready, task.release.assetSize);
            log.accept("[更新] READABLE #"+id+" URI 预检通过");
            if (!activity.getPackageManager().canRequestPackageInstalls()) {
                permission = task;
                state(id, "permission", "请允许爪印工坊安装未知应用，返回后点「继续安装」", 100);
                activity.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + activity.getPackageName())), SOURCES);
                return;
            }
            Intent intent = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, UpdateFileProvider.MIME)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.setClipData(new ClipData("PawPrint", new String[]{UpdateFileProvider.MIME}, new ClipData.Item(uri)));
            activity.startActivity(intent);
            // The installer may query or reopen the URI after reset/close or a subsequent retry.
            active = null;
            state(id, "handedOff", "请在系统界面确认安装。若未成功，可重新下载或点「浏览器更新」手动安装。", 100);
        } catch (IOException failure) {
            log.accept("[更新] ERROR URI #"+id+" "+MaintenanceLog.fault(failure));
            cancel(id);
            state(id, "error", "安装包无法读取，请重新下载或点「浏览器更新」手动安装。", 0);
        } catch (RuntimeException failure) {
            log.accept("[更新] ERROR INTENT #"+id+" "+MaintenanceLog.fault(failure));
            cancel(id);
            state(id, "error", "系统未能打开授权页或安装器，请重试或点「浏览器更新」手动安装。", 0);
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
