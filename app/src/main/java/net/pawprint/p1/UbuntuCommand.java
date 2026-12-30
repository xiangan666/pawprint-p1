package net.pawprint.p1;

/** No interpolated shell source in Termux. The last argument is interpreted by guest bash only. */
final class UbuntuCommand {
    static final String PACKAGE="com.termux", SERVICE=PACKAGE+".app.RunCommandService";
    static final String PERMISSION=PACKAGE+".permission.RUN_COMMAND", PREFIX="/data/data/com.termux/files/";
    static final String PATH=PREFIX+"usr/bin/bash";
    static final int MAX=8192, OUTPUT=32768;
    private static final String LOGIN="exec proot-distro login --isolated --user root pawprint -- /bin/bash --noprofile --norc -c \"$1\"";
    private static final String CHECK=". /etc/os-release && test \"$ID:$VERSION_ID\" = ubuntu:24.04 && test \"$(id -u)\" = 0 && printf 'PawPrint:Ubuntu 24.04\\n'";
    private static final String INSTALL="set -e; export DEBIAN_FRONTEND=noninteractive; "
            +"if ! proot-distro install --help 2>/dev/null | grep -q -- '--name'; then pkg install -y proot-distro; fi; "
            +"proot-distro install --name pawprint ubuntu:24.04; "+LOGIN;
    private UbuntuCommand() {}

    static String[] arguments(String op,String command) {
        if ("stop".equals(op)) return new String[]{"--noprofile","--norc","-c","exec proot-distro kill pawprint"};
        if ("run".equals(op)) {
            if (command==null || command.length()>MAX || command.trim().isEmpty() || command.indexOf(0)>=0) throw new IllegalArgumentException();
        } else if ("check".equals(op)||"install".equals(op)) command=CHECK;
        else throw new IllegalArgumentException();
        return new String[]{"--noprofile","--norc","-c","install".equals(op)?INSTALL:LOGIN,"pawprint",command};
    }
    static long timeout(String op) { return "install".equals(op)?1800000L:"run".equals(op)?300000L:30000L; }
    // A completion trailer distinguishes a genuinely silent command from an empty service acknowledgement.
    static final String TRAILER="\nPawPrint:command-finished\n";
    static String[] framed(String op,String command) {
        String[] a=arguments(op,command);
        a[3]="( "+a[3]+" ); code=$?; printf '%s' '"+TRAILER+"'; exit \"$code\"";
        return a;
    }
    static String unframe(String out) {
        return out.endsWith(TRAILER)?out.substring(0,out.length()-TRAILER.length()):null;
    }
    static String clip(String s) {
        if (s==null) return "";
        if (s.length()<=OUTPUT) return s;
        return s.substring(0,OUTPUT-(Character.isHighSurrogate(s.charAt(OUTPUT-1))?1:0))+"\n…输出已截断";
    }
    static boolean verified(String op,String stdout,int exit) {
        return exit==0 && ("run".equals(op)||"stop".equals(op)||stdout.trim().endsWith("PawPrint:Ubuntu 24.04"));
    }
}
