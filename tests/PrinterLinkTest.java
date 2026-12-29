package net.pawprint.p1;

public final class PrinterLinkTest {
    static void check(boolean ok) { if (!ok) throw new AssertionError(); }
    public static void main(String[] args) {
        PrinterLink link = new PrinterLink();
        check(link.retry(0) == 0);
        link.opened(100);
        check(!link.lost(false) && !link.lost(false) && !link.lost(true));
        check(!link.lost(false) && !link.lost(false) && link.lost(false));
        check(link.retry(200) == 1500);
        link.opened(2000);
        check(link.retry(2200) == 3000 && link.retry(5200) == 6000 && link.retry(12300) == 0);
        link.opened(18000);
        check(link.retry(78000) == 1500 && link.attempt() == 1);
        check(!link.claim(0,0) && !link.claim(1,2) && !link.claim(-1,3));
        check(link.claim(-1,2) && !link.claim(-1,2) && link.claim(-3,6) && !link.claim(-2,4));
        check(link.queued()==3 && !link.claim(-32768,65536) && link.claim(-32767,65534));
        check(PrinterLink.bluetoothUuid(0x180F).toString().startsWith("0000180f-0000-1000-8000-"));
        check(PrinterLink.bluetoothUuid(0x2A19).toString().endsWith("2a19-0000-1000-8000-00805f9b34fb"));
        check(PrinterLink.percent(null)==-1 && PrinterLink.percent(new byte[2])==-1);
        for(int i=0;i<256;i++) check(PrinterLink.percent(new byte[]{(byte)i})==(i>100?-1:i));
        System.out.println("PrinterLinkTest OK: drop debounce, bounded reconnect, receipt IDs, standard battery UUIDs and all 256 byte values");
    }
}
