package net.pawprint.p1;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import java.lang.ref.WeakReference;
import java.util.UUID;
import java.util.function.Consumer;
import org.json.JSONObject;
import static net.pawprint.p1.UbuntuCommand.*;

/** One foreground request at a time, with a single-use, explicit result capability. */
public final class UbuntuBridge {
    interface Events { void send(String type,Object... fields); }
    static final int PERMISSION_REQUEST=300;
    private static final String ACTION="com.termux.RUN_COMMAND";
    private static WeakReference<UbuntuBridge> owner=new WeakReference<>(null);
    private final Activity activity;
    private final Events events;
    private final Consumer<String> log;
    private final Handler main=new Handler(Looper.getMainLooper());
    private PendingIntent callback;
    private String token,op;
    private long active,permission,begin;
    private boolean closed;
    boolean foreground;

    UbuntuBridge(Activity activity,Events events,Consumer<String> log) {this.activity=activity;this.events=events;this.log=log;}
    public static final class Receiver extends BroadcastReceiver {
        @Override public void onReceive(Context context,Intent intent) {
            UbuntuBridge target=owner.get();
            if(target!=null && !target.closed && target.token!=null && target.token.equals(intent.getAction())) target.receive(intent);
        }
    }
    private String installed() {
        try {
            PackageManager pm=activity.getPackageManager();
            ServiceInfo si=pm.getServiceInfo(new ComponentName(PACKAGE,SERVICE),0);
            if(!si.enabled||!si.exported||!PACKAGE.equals(si.packageName)||!PERMISSION.equals(si.permission)
                    ||!PACKAGE.equals(pm.getPermissionInfo(PERMISSION,0).packageName)) return "";
            return MaintenanceLog.version(pm.getPackageInfo(PACKAGE,0).versionName);
        } catch(PackageManager.NameNotFoundException|RuntimeException e) {return "";}
    }
    private boolean granted() {return activity.checkSelfPermission(PERMISSION)==PackageManager.PERMISSION_GRANTED;}
    private void status(String operation,long id,String error) {
        String version=installed();
        events.send("ubuntuStatus","op",operation,"request",id,"version",version,"installed",!version.isEmpty(),"granted",!version.isEmpty()&&granted(),"error",error);
    }
    void permissionResult() {
        long id=permission;permission=0;
        if(!closed && id!=0) status("authorize",id,granted()?"":"未获得运行权限，请到系统应用权限中允许连接 Termux");
    }
    void handle(JSONObject msg) {
        long id=msg.optLong("request",0);String operation=msg.optString("op","");
        if(closed||id<=0||!operation.matches("status|open|authorize|install|check|run|stop")) return;
        boolean info=operation.matches("status|open|authorize");
        try {
            if(operation.equals("status")) {status(operation,id,"");return;}
            if(operation.equals("stop")) {
                if(active==0||op.equals("stop")||msg.optLong("target")!=active) {result(operation,id,-1,"","已无对应任务");return;}
                boolean kill=!op.equals("install");finish(-1,"","已停止等待，原操作可能仍在运行");
                if(!kill) {result(operation,id,-1,"","安装可能继续，请稍后检测");return;}
            } else if(!foreground) throw new IllegalStateException();
            if(operation.equals("open")) {
                Intent launch=activity.getPackageManager().getLaunchIntentForPackage(PACKAGE);
                if(launch==null) launch=new Intent(Intent.ACTION_VIEW,android.net.Uri.parse("https://github.com/termux/termux-app/releases"));
                activity.startActivity(launch);status(operation,id,"");return;
            }
            if(installed().isEmpty()) throw new IllegalStateException();
            if(operation.equals("authorize")) {
                if(permission!=0) {status(operation,id,"请先完成系统授权");return;}
                if(granted()) {status(operation,id,"");return;}
                permission=id;activity.requestPermissions(new String[]{PERMISSION},PERMISSION_REQUEST);return;
            }
            if(!granted()) throw new SecurityException();
            if(active!=0) {result(operation,id,-1,"","上一任务仍在进行");return;}
            String[] args=framed(operation,msg.optString("command",null));
            active=id;op=operation;begin=SystemClock.elapsedRealtime();owner=new WeakReference<>(this);
            token=activity.getPackageName()+".ubuntu."+UUID.randomUUID();
            // Termux must fill in the result Bundle. Fix both destination and action before sharing.
            Intent reply=new Intent(activity,Receiver.class).setAction(token).setPackage(activity.getPackageName());
            // Cancel on the first terminal result, not on a possible empty acknowledgement.
            callback=PendingIntent.getBroadcast(activity,0,reply,Build.VERSION.SDK_INT>=31?PendingIntent.FLAG_MUTABLE:0);
            Intent intent=new Intent(ACTION).setClassName(PACKAGE,SERVICE).putExtra(ACTION+"_PATH",PATH)
                    .putExtra(ACTION+"_ARGUMENTS",args).putExtra(ACTION+"_WORKDIR",PREFIX+"home")
                    .putExtra(ACTION+"_BACKGROUND",true).putExtra(ACTION+"_PENDING_INTENT",callback);
            if(activity.startForegroundService(intent)==null) throw new IllegalStateException();
            log.accept("[Ubuntu] BEGIN "+op+" #"+active);
            main.postDelayed(timeoutTask,timeout(operation));
        } catch(RuntimeException e) {
            String error=e instanceof IllegalArgumentException?"请检查命令长度和格式":"请确认应用在前台、已安装官方 Termux，并已授权和开启外部命令";
            log.accept("[Ubuntu] ERROR START "+operation+" #"+id+" "+MaintenanceLog.fault(e));
            if(info) {if(permission==id) permission=0;status(operation,id,error);}
            else if(active==id&&operation.equals(op)) finish(-1,"",error);else result(operation,id,-1,"",error);
        }
    }
    private final Runnable timeoutTask=()->finish(-1,"","等待超时，执行结果未知。请先核对环境，不要重复提交");
    private void receive(Intent intent) {
        try {
            Bundle r=intent.getBundleExtra("result");
            if(r==null||r.getInt("err",0)!=Activity.RESULT_OK||!r.containsKey("exitCode")) {finish(-1,"","Termux 未返回有效结果，请核对权限与外部命令设置");return;}
            int exit=r.getInt("exitCode",-1);String raw=r.getString("stdout",""),err=r.getString("stderr","");
            if(raw.isEmpty()&&err.isEmpty()&&exit==0) return;
            String out=unframe(raw);
            if(out==null) {finish(-1,"","未收到命令完成标记，执行结果未知");return;}
            String error="";
            if(exit<0) error="未获得退出码，执行结果未知";
            else if(!op.equals("run")&&!verified(op,out,exit)) error=op.equals("stop")?"停止未确认，请检查专用环境":"环境校验失败，请检查 PRoot-Distro 5 和 Ubuntu 24.04";
            finish(exit,clip(out+(err.isEmpty()?"":"\n"+err)),error,clip(out));
        } catch(RuntimeException e) {if(active!=0) finish(-1,"","结果格式异常，未自动重试");}
    }
    private void result(String operation,long id,int exit,String output,String error) {
        if(!closed) events.send("ubuntuResult","request",id,"op",operation,"exit",exit,"output",output,"error",error);
    }
    private void finish(int exit,String output,String error) {
        finish(exit,output,error,output);
    }
    private void finish(int exit,String output,String error,String stdout) {
        if(active==0) return;
        String operation=op;long id=active;
        log.accept("[Ubuntu] "+operation+" #"+id+(error.isEmpty()&&exit==0?" OK":" ERROR")+" exit="+exit+" "+(SystemClock.elapsedRealtime()-begin)+"ms");
        clear();
        if(!closed) events.send("ubuntuResult","request",id,"op",operation,"exit",exit,"output",output,"stdout",stdout,"error",error);
    }
    private void clear() {
        main.removeCallbacks(timeoutTask);token=null;active=0;op=null;
        if(callback!=null) {callback.cancel();callback=null;}
        if(owner.get()==this) owner.clear();
    }
    void reset() {permission=0;clear();}
    void close() {closed=true;reset();}
}
