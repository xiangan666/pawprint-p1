package net.pawprint.p1;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** 只连接本次测试对象自己的 IPv4 回环临时端口，不使用设备、持久凭据、网络服务或真实工具。 */
public final class McpServerTest {
    private static final String LATEST = "2025-11-25";
    private static final String TOOL = "{\"name\":\"board.preview\",\"description\":\"预览草稿\",\"inputSchema\":{\"type\":\"object\"}}";
    private static final String TOOLS = "{\"tools\":[" + TOOL + "]}";
    private static final String OK = "{\"ok\":true,\"revision\":3}";
    private static final String PRIVATE = "仅限测试的内部错误";
    private static final String READY = notify("notifications/initialized", "{}");

    private static void check(boolean ok) { if (!ok) throw new AssertionError(); }
    private static byte[] bytes(String text) { return text.getBytes(StandardCharsets.UTF_8); }

    private static String notify(String name, String params) {
        return "{\"jsonrpc\":\"2.0\",\"method\":\"" + name + "\",\"params\":" + params + "}";
    }

    private static String rpc(String id, String name, String params) {
        return "{\"id\":" + id + "," + notify(name, params).substring(1);
    }

    private static String initialize(String version) {
        return rpc("0", "initialize", "{\"protocolVersion\":\"" + version + "\",\"capabilities\":{},"
                + "\"clientInfo\":{\"name\":\"offline\",\"version\":\"1.0\"}}");
    }

    private static String call(String id, String args) {
        return rpc(id, "tools/call", "{\"name\":\"board.preview\",\"arguments\":" + args + "}");
    }

    private static final class Reply {
        final String body, headers;
        final int status;

        Reply(Socket socket) throws IOException {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (Socket owned = socket; InputStream in = owned.getInputStream()) {
                byte[] chunk = new byte[8192];
                int n;
                while ((n = in.read(chunk)) != -1) {
                    check(out.size() + n <= 5 * 1024 * 1024);
                    out.write(chunk, 0, n);
                }
            }
            String raw = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(out.toByteArray())).toString();
            int line = raw.indexOf("\r\n\r\n");
            check(line > 0 && raw.startsWith("HTTP/1.1 ") && !raw.contains(PRIVATE));
            headers = raw.substring(0, line);
            body = raw.substring(line + 4);
            status = Integer.parseInt(raw.substring(9, 12));
            check(!headers.toLowerCase(Locale.ROOT).contains("access-control-allow"));
            check(header("connection").equalsIgnoreCase("close"));
            if (status != 204) check(Integer.parseInt(header("content-length")) == bytes(body).length);
        }

        String header(String name) {
            for (String line : headers.split("\r\n")) {
                int pos = line.indexOf(':');
                if (pos > 0 && line.substring(0, pos).equalsIgnoreCase(name)) return line.substring(pos + 1).trim();
            }
            return "";
        }

        void expect(int code) { check(status == code); }
        void error(int code) { check(body.contains("\"error\":{") && body.contains("\"code\":" + code)); }
    }

    private static final class Client {
        final McpServer server;
        String sid = "", protocol = "";
        Client(McpServer server) { this.server = server; }

        String headers(String method, int length) {
            return method + " /mcp HTTP/1.1\r\nHost: 127.0.0.1:" + server.port()
                    + "\r\nAuthorization: Bearer " + server.token() + "\r\nAccept: application/json, text/event-stream\r\n"
                    + (sid.isEmpty() ? "" : "Mcp-Session-Id: " + sid + "\r\n")
                    + (protocol.isEmpty() ? "" : "MCP-Protocol-Version: " + protocol + "\r\n")
                    + "Content-Type: application/json; charset=UTF-8\r\nContent-Length: " + length + "\r\n";
        }

        Socket send(String headers, byte[] body) throws IOException {
            Socket socket = new Socket(InetAddress.getByAddress(new byte[]{127, 0, 0, 1}), server.port());
            socket.setSoTimeout(15000);
            ByteArrayOutputStream request = new ByteArrayOutputStream();
            request.write(bytes(headers + "\r\n"));
            request.write(body);
            socket.getOutputStream().write(request.toByteArray());
            return socket;
        }

        Socket start(String body) throws IOException { return send(headers("POST", bytes(body).length), bytes(body)); }
        Reply post(String body) throws IOException { return new Reply(start(body)); }
        Reply raw(String headers) throws IOException { return new Reply(send(headers, new byte[0])); }
        void delete() throws IOException { raw(headers("DELETE", 0)).expect(204); }

        void open(String requested, String selected) throws IOException {
            Reply ack = post(initialize(requested));
            ack.expect(200);
            check(ack.body.contains("\"protocolVersion\":\"" + selected + "\"") && ack.body.contains("\"tools\":{}"));
            sid = ack.header("mcp-session-id");
            protocol = selected.equals("2025-03-26") ? "" : selected;
            check(sid.length() >= 22 && !sid.equals(server.token()) && !server.alive(sid) && !ack.body.contains(server.token()));
        }

        void ready() throws IOException {
            Reply ack = post(READY);
            ack.expect(202);
            check(ack.body.isEmpty() && server.alive(sid));
        }
    }

    private static void transport(Client c) throws IOException {
        String h = c.headers("POST", 1);
        c.raw(h.replace("Authorization: Bearer " + c.server.token() + "\r\n", "")).expect(401);
        c.raw(h.replace("Bearer ", "Basic ")).expect(401);
        c.raw(h.replace(c.server.token(), "invalid")).expect(401);
        c.raw(h.replace("127.0.0.1", "other.invalid")).expect(403);
        c.raw(h + "Origin: null\r\n").expect(403);
        c.raw(h + "Origin: https://example.invalid\r\n").expect(403);
        c.raw(h + "Sec-Fetch-Site: cross-site\r\n").expect(403);
        c.raw(h.replace("/mcp", "/mcp?extra=1")).expect(404);
        c.raw(h + "content-length: 1\r\n").expect(400);
        c.raw(h + "Host: 127.0.0.1\r\n").expect(400);
        c.raw(h + "Transfer-Encoding: chunked\r\n").expect(400);
        c.raw(h + "MCP-Protocol-Version: 2000-01-01\r\n").expect(400);
        c.raw(h.replace("Content-Length: 1", "Content-Length: -1")).expect(400);
        c.raw(h.replace("Content-Length: 1\r\n", "")).expect(411);
        c.raw(c.headers("POST", 1024 * 1024 + 1)).expect(413);
        c.raw(h.replace("application/json;", "text/plain;")).expect(415);
        c.raw(h.replace("charset=UTF-8", "charset=UTF-16")).expect(415);
        c.raw(h.replace("application/json, ", "")).expect(406);
        StringBuilder tooMany = new StringBuilder(h);
        for (int i = 0; i < 64; i++) tooMany.append("X-Test-").append(i).append(": 0\r\n");
        c.raw(tooMany.toString()).expect(431);
        c.raw(c.headers("GET", 0)).expect(405);
        c.raw(c.headers("OPTIONS", 0)).expect(405);
        new Reply(c.send(h, new byte[]{(byte) 0xff})).expect(400);
        try (Socket shortBody = c.send(c.headers("POST", 3), bytes("{}"))) {
            shortBody.shutdownOutput();
            new Reply(shortBody).expect(400);
        }
        c.post(rpc("1", "ping", "{}")).expect(400);
        c.post(rpc("1", "initialize", "{\"protocolVersion\":1}")).error(-32602);
        c.raw(h).expect(408); // 有报头却一直没有正文
    }

    private static void protocol(McpServer server, AtomicInteger calls) throws IOException {
        Client c = new Client(server);
        transport(c);
        c.open(LATEST, LATEST);
        c.post(call("1", "{}")).error(-32002);
        check(calls.get() == 0);
        c.ready();
        c.protocol = "2025-06-18";
        c.post(rpc("2", "tools/list", "{}")).expect(400);
        c.protocol = LATEST;
        check(c.post(rpc("2", "tools/list", "{}")).body.contains(TOOL));
        c.post(rpc("3", "not-a-method", "{}")).error(-32601);
        c.post(rpc("4", "tools/call", "{\"name\":\"unknown\"}")).error(-32602);
        c.post(call("5", "[]")).error(-32602);
        c.post(call("null", "{}")).error(-32600);
        c.post(call("1.5", "{}")).error(-32600);
        c.post(call("true", "{}")).error(-32600);
        c.post(call("6", "{\"a\":null,\"\\u0061\":2}")).error(-32700);
        c.post(call("7", "{\"x\":\"\\uD800\"}")).error(-32700);
        c.post(call("8", "{\"a\":01}")).error(-32700);
        c.post(call("9", "{}") + "{}").error(-32700);
        c.post(call("9", "{\"x\":1e999}")).error(-32700);
        String nested = "{}";
        for (int i = 0; i < 36; i++) nested = "{\"a\":" + nested + "}";
        c.post(call("9", nested)).error(-32700);
        c.post("[]").error(-32600);
        Reply notification = c.post(notify("tools/call", "{\"name\":\"board.preview\"}"));
        check(notification.body.isEmpty() && calls.get() == 0);
        String request = call("\"草稿🐾\"", "{\"x\":1.25,\"text\":\"测试\"}");
        Reply result = c.post(request);
        result.expect(200);
        check(result.body.contains("\"id\":\"草稿🐾\"") && result.body.contains("\"type\":\"text\"")
                && result.body.contains("\\\"revision\\\":3") && result.body.contains("\"isError\":false"));
        c.post(request).error(-32600);
        check(calls.get() == 1);
        check(c.post(call("10", "{\"fail\":true}")).body.contains("\"isError\":true"));
        c.post(call("11", "{\"throw\":true}")).error(-32603);
        c.post(call("12", "{\"bad\":true}")).error(-32603);
        check(c.post(call("13", "{\"png\":true}")).body.length() > 1024 * 1024);
        check(c.post(rpc("14", "ping", "{}")).body.contains("\"result\":{}"));
        check(c.post("{\"jsonrpc\":\"2.0\",\"method\":\"ping\",\"id\":\"a\\\"\\t\"}").body.contains("\"result\":{}"));
        c.post(rpc("0", "tools/list", "{}")).error(-32600);
        c.post(call("16", "{\"oversize\":true}")).error(-32603);
        c.delete();
        check(!server.alive(c.sid));
        c.post(call("15", "{}")).expect(404);
        for (String requested : new String[]{"2025-06-18", "2025-03-26", "2099-12-31"}) {
            Client older = new Client(server);
            older.open(requested, requested.startsWith("2099") ? LATEST : requested);
            older.ready();
            older.post(rpc("2", "tools/list", "{}")).expect(200);
            older.delete();
        }
    }

    private static void catalog() throws IOException {
        char[] sample = new char[1100000];
        Arrays.fill(sample, 'a');
        String large = TOOLS.replace("预览草稿", new String(sample));
        try (McpServer server = new McpServer(0, large, (call, name, arguments) -> OK)) {
            Client c = new Client(server);
            c.open(LATEST, LATEST);
            c.ready();
            check(c.post(rpc("1", "tools/list", "{}")).body.contains(large));
        }
        for (String invalid : new String[]{"{}", "{\"tools\":[" + TOOL + "," + TOOL + "]}", TOOLS.replace("board.preview", " ")}) {
            try {
                new McpServer(0, invalid, (call, name, arguments) -> OK).close();
                throw new AssertionError();
            } catch (IOException expected) { check(!expected.getMessage().contains("board.preview")); }
        }
    }

    private static void parallel() throws Exception {
        CountDownLatch started = new CountDownLatch(2), release = new CountDownLatch(1);
        AtomicInteger executions = new AtomicInteger();
        try (McpServer server = new McpServer(0, TOOLS, (call, name, json) -> {
            executions.incrementAndGet();
            started.countDown();
            check(json.equals("{}") && release.await(6, TimeUnit.SECONDS) && call.valid());
            return OK;
        })) {
            Client a = new Client(server), b = new Client(server);
            a.open(LATEST, LATEST); a.ready();
            b.open(LATEST, LATEST); b.ready();
            String req = rpc("1", "tools/call", "{\"name\":\"board.preview\"}");
            try (Socket first = a.start(req); Socket second = b.start(req)) {
                check(started.await(3, TimeUnit.SECONDS));
                a.post(call("2", "{}")).error(-32000);
                a.post(notify("notifications/cancelled", "{\"requestId\":1}")).expect(202);
                new Reply(first).error(-32800);
                release.countDown();
                check(new Reply(second).body.contains("\"isError\":false"));
                check(executions.get() == 2);
            }
        }
    }

    private static final class Blocked implements McpServer.Handler {
        final CountDownLatch started = new CountDownLatch(1), ended = new CountDownLatch(1);
        volatile McpServer.Call seen;

        @Override public String call(McpServer.Call call, String name, String args) throws InterruptedException {
            seen = call;
            started.countDown();
            try { new CountDownLatch(1).await(14, TimeUnit.SECONDS); }
            finally { ended.countDown(); }
            return OK;
        }
    }

    private static void invalidation(String action) throws Exception {
        Blocked handler = new Blocked();
        McpServer server = new McpServer(0, TOOLS, handler);
        Client c = new Client(server);
        try {
            c.open(LATEST, LATEST);
            c.ready();
            String req = call("42", "{}");
            try (Socket pending = c.start(req)) {
                check(handler.started.await(3, TimeUnit.SECONDS));
                check(handler.seen.valid() && handler.seen.session().equals(c.sid));
                check(handler.seen.remainingMillis() > 0 && handler.seen.remainingMillis() <= 8000);
                c.post(req).error(-32600);
                if (action.equals("cancel")) {
                    c.post(notify("notifications/cancelled", "{\"requestId\":42}")).expect(202);
                    new Reply(pending).error(-32800);
                    c.post(req).error(-32600);
                } else if (action.equals("delete")) {
                    c.delete();
                    check(!server.alive(c.sid));
                } else if (action.equals("close")) server.close();
                else new Reply(pending).error(-32001);
                check(!handler.seen.valid() && handler.seen.remainingMillis() == 0);
                check(handler.ended.await(2, TimeUnit.SECONDS));
            }
        } finally { server.close(); }
        check(!server.alive(c.sid));
    }

    public static void main(String[] args) throws Exception {
        AtomicInteger calls = new AtomicInteger();
        String oldToken, oldSid;
        try (McpServer server = new McpServer(0, TOOLS, (call, name, json) -> {
            check(name.equals("board.preview") && call.valid() && !json.contains(call.session()));
            calls.incrementAndGet();
            if (json.contains("fail")) return "{\"ok\":false,\"error\":\"草稿已变化\"}";
            if (json.contains("throw")) throw new IOException(PRIVATE);
            if (json.contains("bad")) return "{\"ok\":true,\"ok\":false}";
            if (json.contains("png") || json.contains("oversize")) {
                char[] sample = new char[json.contains("png") ? 1400000 : 2 * 1024 * 1024];
                Arrays.fill(sample, 'A');
                return "{\"ok\":true,\"png\":\"" + new String(sample) + "\"}";
            }
            check(json.contains("1.25") && json.contains("测试"));
            return OK;
        })) {
            oldToken = server.token();
            check(oldToken.length() >= 40 && server.port() > 0);
            protocol(server, calls);
            Client c = new Client(server);
            c.open(LATEST, LATEST);
            c.ready();
            oldSid = c.sid;
        }
        try (McpServer fresh = new McpServer(0, TOOLS, (call, name, json) -> OK)) {
            check(!fresh.token().equals(oldToken) && !fresh.alive(oldSid));
            Client c = new Client(fresh);
            c.raw(c.headers("POST", 2).replace(fresh.token(), oldToken)).expect(401);
            c.sid = oldSid;
            c.protocol = LATEST;
            c.post(call("123", "{}")).expect(404);
        }
        catalog();
        parallel();
        for (String action : new String[]{"cancel", "delete", "close", "timeout"}) invalidation(action);
    }
}
