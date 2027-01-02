package net.pawprint.p1;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/** 用模拟会话验证跨页面请求关联；不启动服务、不加载 Android。 */
public final class McpCallsTest {
    private static final String OK = "{\"ok\":true,\"name\":\"价目表\"}";

    private static void check(boolean valid) { if (!valid) throw new AssertionError(); }

    private static void pairing() throws Exception {
        Set<String> sessions = new HashSet<>(Arrays.asList("session-one", "session-two"));
        McpCalls calls = new McpCalls(sessions::contains);
        check(calls.open("not-live", () -> true) == null);
        McpCalls.Ticket one = calls.open("session-one", () -> true);
        McpCalls.Ticket two = calls.open("session-two", () -> true);
        check(one.request > 0 && two.request > one.request && calls.valid(one.request));
        check(!one.client.contains("session-one") && !one.client.equals(two.client));
        check(calls.alive(one.client) && !calls.alive("session-one") && !calls.alive(null));
        for (double id : new double[]{0, -1, one.request + 0.1, Double.NaN, Double.POSITIVE_INFINITY, 9007199254740992d})
            check(!calls.valid(id) && !calls.reply(id, OK));
        check(calls.reply(two.request, OK) && !calls.reply(two.request, OK));
        check(!calls.valid(two.request) && calls.valid(one.request) && calls.alive(two.client));
        check(calls.reply(one.request, "{\"ok\":false}") && !calls.valid(one.request));
        check(OK.equals(calls.await(two, 25)) && "{\"ok\":false}".equals(calls.await(one, 25)));
        McpCalls.Ticket next = calls.open("session-one", () -> true);
        check(one.client.equals(next.client) && next.request > two.request);
        sessions.remove("session-one");
        check(!calls.alive(one.client) && calls.alive(two.client));
        check(!calls.valid(next.request) && !calls.reply(next.request, OK));
        calls.close();
        check(!calls.alive(two.client) && calls.open("session-two", () -> true) == null);
        McpCalls replacement = new McpCalls(sessions::contains);
        McpCalls.Ticket fresh = replacement.open("session-two", () -> true);
        check(fresh.request > next.request && !fresh.client.equals(two.client));
        check(!replacement.reply(next.request, OK) && !replacement.alive(two.client));
        replacement.close();
    }

    private static void invalidation() throws Exception {
        McpCalls calls = new McpCalls(s -> true);
        AtomicBoolean live = new AtomicBoolean(true);
        McpCalls.Ticket cancelled = calls.open("one", live::get);
        live.set(false);
        check(!calls.valid(cancelled.request) && !calls.reply(cancelled.request, OK));
        check(calls.await(cancelled, 1) == null && calls.open("one", live::get) == null);
        McpCalls.Ticket timeout = calls.open("one", () -> true);
        check(calls.await(timeout, 1) == null && !calls.valid(timeout.request) && !calls.reply(timeout.request, OK));
        McpCalls.Ticket pending = calls.open("one", () -> true);
        CountDownLatch started = new CountDownLatch(1);
        FutureTask<String> waiter = new FutureTask<>(() -> { started.countDown(); return calls.await(pending, 8000); });
        new Thread(waiter).start();
        check(started.await(1, TimeUnit.SECONDS));
        calls.close();
        check(waiter.get(1, TimeUnit.SECONDS) == null && !calls.valid(pending.request));
        check(!calls.reply(pending.request, OK) && !calls.alive(pending.client));
    }

    private static void cancellation() throws Exception {
        McpCalls calls = new McpCalls(s -> true);
        McpCalls.Ticket pending = calls.open("one", () -> true);
        CountDownLatch started = new CountDownLatch(1);
        FutureTask<Boolean> waiter = new FutureTask<>(() -> {
            started.countDown();
            try { calls.await(pending, 8000); return false; }
            catch (InterruptedException cancelled) { return true; }
        });
        Thread worker = new Thread(waiter);
        worker.start();
        check(started.await(1, TimeUnit.SECONDS));
        worker.interrupt();
        check(waiter.get(1, TimeUnit.SECONDS) && !calls.valid(pending.request) && !calls.reply(pending.request, OK));
        check(calls.alive(pending.client));
        calls.close();
    }

    private static void sessionLimit() {
        Set<String> sessions = new HashSet<>();
        McpCalls calls = new McpCalls(sessions::contains);
        for (int i = 0; i < 16; i++) {
            sessions.add("session" + i);
            McpCalls.Ticket ticket = calls.open("session" + i, () -> true);
            check(ticket != null && calls.reply(ticket.request, OK));
        }
        sessions.add("fresh");
        check(calls.open("fresh", () -> true) == null);
        sessions.remove("session0");
        check(calls.open("fresh", () -> true) != null);
        calls.close();
    }

    private static void size() throws Exception {
        McpCalls calls = new McpCalls(s -> true);
        char[] chars = new char[2 * 1024 * 1024 - 21];
        Arrays.fill(chars, 'A');
        String prefix = "{\"ok\":true,\"data\":\"";
        String exact = prefix + new String(chars) + "\"}";
        check(exact.length() == 2 * 1024 * 1024);
        McpCalls.Ticket full = calls.open("one", () -> true);
        check(calls.reply(full.request, exact) && exact.equals(calls.await(full, 25)));
        McpCalls.Ticket large = calls.open("one", () -> true);
        check(!calls.reply(large.request, exact.replace('A', '茶')) && !calls.valid(large.request));
        check(calls.await(large, 25).contains("\"ok\":false"));
        calls.close();
    }

    public static void main(String[] args) throws Exception {
        pairing();
        invalidation();
        cancellation();
        sessionLimit();
        size();
    }
}
