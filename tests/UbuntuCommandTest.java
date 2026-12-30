package net.pawprint.p1;
import static net.pawprint.p1.UbuntuCommand.*;
public final class UbuntuCommandTest {
    static void check(boolean v){if(!v)throw new AssertionError();}
    public static void main(String[] args){
        String command="printf '%s' 'hello, world!'; echo \"$HOME\"\nexit 3";
        String[] a=arguments("run",command);
        check(a.length==6&&a[5].equals(command)&&a[3].contains("--isolated --user root pawprint --")&&!a[3].contains(command)&&a[3].endsWith("\"$1\""));
        check(arguments("install",command)[3].contains("install --name pawprint ubuntu:24.04"));
        check(arguments("stop",command)[3].equals("exec proot-distro kill pawprint"));
        check(!arguments("check",command)[5].contains(command));
        check(framed("run",command)[5].equals(command)&&!framed("run",command)[3].contains(command));
        check(framed("stop",null)[3].contains(TRAILER)&&framed("run",command)[3].endsWith("exit \"$code\""));
        check(unframe("")==null&&unframe(TRAILER).isEmpty()&&unframe("PAW::END"+TRAILER).equals("PAW::END"));
        for(String bad:new String[]{null," ","\0bad",new String(new char[MAX+1]).replace('\0','x')}) {
            try {arguments("run",bad);throw new AssertionError();}catch(IllegalArgumentException expected){}
        }
        check(timeout("install")>timeout("run")&&timeout("run")>timeout("check"));
        check(!verified("check","",0)&&verified("check","PawPrint:Ubuntu 24.04\n",0)&&!verified("run","",1));
        check(clip(new String(new char[OUTPUT+500])).endsWith("已截断"));
        System.out.println("Ubuntu: isolated guest argv, check/install/stop, output & timeout limits OK");
    }
}
