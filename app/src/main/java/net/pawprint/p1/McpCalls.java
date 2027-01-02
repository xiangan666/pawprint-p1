package net.pawprint.p1;

import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.BooleanSupplier;
import java.util.function.Predicate;

/** 每次开启服务独有的会话代号和回包表。只让工作线程等待，页面线程和 JS 桥不等回执。 */
final class McpCalls {
    private static final AtomicLong SERIAL = new AtomicLong();
    private static final long MAX_ID = (1L << 53) - 1;
    private static final int MAX_REPLY = 2 * 1024 * 1024;
    private static final String TOO_LARGE = "{\"ok\":false,\"error\":\"页面结果为空或超过 2 MiB，请在手机上核对\"}";
    private final Map<String, String> sessions = new HashMap<>();
    private final Map<Long, Ticket> pending = new HashMap<>();
    private final Predicate<String> connected;
    private boolean closed;

    McpCalls(Predicate<String> connected) { this.connected = connected; }

    static final class Ticket {
        final long request;
        final String client;
        private final BooleanSupplier live;
        private final CountDownLatch done = new CountDownLatch(1);
        private String answer;

        private Ticket(long request, String client, BooleanSupplier live) {
            this.request = request;
            this.client = client;
            this.live = live;
        }
    }

    synchronized Ticket open(String session, BooleanSupplier live) {
        if (closed || !live.getAsBoolean() || !connected.test(session)) return null;
        String client = null;
        for (Map.Entry<String, String> entry : sessions.entrySet()) {
            if (entry.getValue().equals(session)) { client = entry.getKey(); break; }
        }
        if (client == null) {
            if (sessions.size() >= 16) sessions.values().removeIf(id -> !connected.test(id));
            if (sessions.size() >= 16) return null;
            client = UUID.randomUUID().toString();
            sessions.put(client, session);
        }
        long id = SERIAL.incrementAndGet();
        if (id <= 0 || id > MAX_ID) return null;
        Ticket ticket = new Ticket(id, client, live);
        pending.put(id, ticket);
        return ticket;
    }

    synchronized boolean alive(String client) {
        if (closed || client == null || client.length() != 36) return false;
        String id = sessions.get(client);
        return id != null && connected.test(id);
    }

    synchronized boolean valid(double request) {
        if (!(request > 0 && request <= MAX_ID && request == (long) request)) return false;
        Ticket ticket = pending.get((long) request);
        return ticket != null && ticket.live.getAsBoolean() && alive(ticket.client);
    }

    boolean reply(double request, String json) {
        if (!valid(request)) return false;
        // 完整 JSON 在协议层工作线程校验。大图的字节检查不占用生命周期锁。
        boolean fits = json != null && !json.isEmpty() && json.length() <= MAX_REPLY
                && json.getBytes(StandardCharsets.UTF_8).length <= MAX_REPLY;
        synchronized (this) {
            if (!valid(request)) return false;
            Ticket ticket = pending.remove((long) request);
            ticket.answer = fits ? json : TOO_LARGE;
            ticket.done.countDown();
            return fits;
        }
    }

    String await(Ticket ticket, long millis) throws InterruptedException {
        try {
            if (!ticket.live.getAsBoolean() || !ticket.done.await(Math.min(millis, 8000), TimeUnit.MILLISECONDS)) return null;
            return ticket.live.getAsBoolean() && alive(ticket.client) ? ticket.answer : null;
        } finally { discard(ticket); }
    }

    synchronized void discard(Ticket ticket) { pending.remove(ticket.request); }

    synchronized void close() {
        closed = true;
        for (Ticket ticket : pending.values()) ticket.done.countDown();
        pending.clear();
        sessions.clear();
    }
}
