package net.pawprint.p1;

import java.io.BufferedInputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;

import net.pawprint.p1.McpJson.Obj;

/** 用户开启期间的单端点 Streamable HTTP：只收 IPv4 回环连接，单连接单消息，无 SSE 或后台重试。 */
final class McpServer implements AutoCloseable {
    interface Handler { String call(Call call, String toolName, String argumentsJson) throws Exception; }

    private static final String LATEST = "2025-11-25", LEGACY = "2025-03-26";
    private static final int MAX_BODY = 1024 * 1024, MAX_RESULT = 2 * MAX_BODY;
    private static final int MAX_SESSIONS = 16, MAX_IDS = 4096;
    private static final Pattern TOOL_NAME = Pattern.compile("[A-Za-z0-9_.-]{1,128}");
    private static final Pattern HEADER = Pattern.compile("[!#$%&'*+.^_`|~0-9A-Za-z-]+");
    private static final Pattern JSON = Pattern.compile("(?i)application/json(?:[ \\t]*;[ \\t]*charset[ \\t]*=[ \\t]*(?:utf-8|\"utf-8\"))?");

    private final ServerSocket listener;
    private final SecureRandom random = new SecureRandom();
    private final String bearer = secret();
    private final Handler handler;
    private final String tools;
    private final Set<String> names = new HashSet<>();
    private final Map<String, Session> sessions = new HashMap<>();
    private final Set<Socket> clients = new HashSet<>();
    private final ThreadPoolExecutor http = pool(6, "PawMcpHttp"), workers = pool(2, "PawMcpTool");
    private final ScheduledThreadPoolExecutor timer = new ScheduledThreadPoolExecutor(1, r -> thread(r, "PawMcpTimer"));
    private volatile boolean closed;

    McpServer(int port, String toolsJson, Handler handler) throws IOException {
        if (port < 0 || port > 65535 || handler == null) throw new IOException("服务参数无效");
        this.handler = handler;
        tools = toolsJson;
        validateTools();
        timer.setRemoveOnCancelPolicy(true);
        listener = new ServerSocket();
        try {
            listener.setReuseAddress(true);
            listener.bind(new InetSocketAddress(InetAddress.getByAddress(new byte[]{127, 0, 0, 1}), port), 8);
            thread(this::accept, "PawMcpListener").start();
        } catch (IOException | RuntimeException e) {
            close();
            throw new IOException("无法开启本机服务，请检查端口是否被占用");
        }
    }

    private static boolean bounded(String text) {
        return text != null && text.length() <= MAX_RESULT && text.getBytes(StandardCharsets.UTF_8).length <= MAX_RESULT;
    }

    private void validateTools() throws IOException {
        try {
            Object catalog = bounded(tools) ? McpJson.parse(tools, 65536) : null;
            Object list = catalog instanceof Obj ? ((Obj) catalog).get("tools") : null;
            if (!(list instanceof List) || ((List<?>) list).size() > 512) throw new IllegalArgumentException();
            for (Object item : (List<?>) list) {
                if (!(item instanceof Obj)) throw new IllegalArgumentException();
                Obj tool = (Obj) item;
                Object name = tool.get("name");
                if (!(name instanceof String) || !TOOL_NAME.matcher((String) name).matches() || !names.add((String) name)
                        || !(tool.get("inputSchema") instanceof Obj)) throw new IllegalArgumentException();
            }
        } catch (IllegalArgumentException invalid) { throw new IOException("MCP 工具清单无效或过大"); }
    }

    String token() { return closed ? "" : bearer; }
    int port() { return listener.getLocalPort(); }

    private String secret() {
        byte[] data = new byte[32];
        random.nextBytes(data);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(data);
    }

    private static Thread thread(Runnable task, String name) {
        Thread thread = new Thread(task, name);
        thread.setDaemon(true);
        return thread;
    }

    // HTTP 仍能处理取消或释放；耗时业务不占满传输线程，也不排队等页面恢复。
    private static ThreadPoolExecutor pool(int max, String name) {
        return new ThreadPoolExecutor(0, max, 30, TimeUnit.SECONDS, new SynchronousQueue<>(), r -> thread(r, name));
    }

    private void accept() {
        try {
            while (!closed) {
                Socket peer = listener.accept();
                synchronized (this) {
                    if (closed || !listener.getInetAddress().equals(peer.getInetAddress())) { release(peer); continue; }
                    clients.add(peer);
                    try { http.execute(() -> serve(peer)); }
                    catch (RejectedExecutionException busy) { clients.remove(peer); release(peer); }
                }
            }
        } catch (IOException | RuntimeException e) { close(); }
    }

    private static void release(Closeable resource) {
        try { resource.close(); }
        catch (IOException ignored) { /* 已失效的连接不再复用。 */ }
    }

    @Override public synchronized void close() {
        if (closed) return;
        closed = true;
        for (Session session : sessions.values()) session.end();
        sessions.clear();
        release(listener);
        for (Socket peer : clients) release(peer);
        clients.clear();
        workers.shutdownNow();
        http.shutdownNow();
        timer.shutdownNow();
    }

    private static final class Session {
        final String id, version;
        final Set<Object> ids = new HashSet<>();
        final Map<Object, Call> running = new HashMap<>();
        boolean ready;
        volatile boolean ended;
        long last = System.nanoTime();

        Session(String id, String version) { this.id = id; this.version = version; }
        boolean expired() { return System.nanoTime() - last >= TimeUnit.MINUTES.toNanos(ready ? 30 : 1); }
        void end() {
            ended = true;
            for (Call call : running.values()) call.stop();
            running.clear();
        }
    }

    synchronized boolean alive(String session) {
        Session current = sessions.get(session);
        return !closed && current != null && current.ready && !current.expired();
    }

    static final class Call {
        private final Session owner;
        private final long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(8);
        private final FutureTask<String> task;
        private volatile boolean stopped;

        private Call(Session owner, Handler handler, String name, String arguments) {
            this.owner = owner;
            task = new FutureTask<>(() -> {
                if (!valid()) throw new CancellationException();
                return handler.call(this, name, arguments);
            });
        }

        String session() { return owner.id; }
        boolean valid() { return !stopped && !owner.ended && !task.isDone() && deadline - System.nanoTime() > 0; }
        long remainingMillis() {
            long left = deadline - System.nanoTime();
            return valid() ? (left + 999999) / 1000000 : 0;
        }

        private void stop() { stopped = true; task.cancel(true); }
    }

    private static final class HttpError extends Exception {
        private static final long serialVersionUID = 1L;
        final int status;
        HttpError(int status) { this.status = status; }
    }

    private static final class Reply {
        final int status;
        final String body, session;
        Reply(int status) { this(status, "", null); }
        Reply(int status, String body, String session) { this.status = status; this.body = body; this.session = session; }

        void send(OutputStream out) throws IOException {
            byte[] data = body.getBytes(StandardCharsets.UTF_8);
            String headers = "HTTP/1.1 " + status + (status < 300 ? " OK" : " Error") + "\r\nConnection: close\r\nCache-Control: no-store\r\n"
                    + (status == 204 ? "" : "Content-Length: " + data.length + "\r\n")
                    + (status == 401 ? "WWW-Authenticate: Bearer\r\n" : "")
                    + (status == 405 ? "Allow: POST, DELETE\r\n" : "")
                    + (session == null ? "" : "Mcp-Session-Id: " + session + "\r\n")
                    + (data.length == 0 ? "" : "Content-Type: application/json; charset=utf-8\r\n") + "\r\n";
            out.write(headers.getBytes(StandardCharsets.US_ASCII));
            out.write(data);
        }
    }

    private void serve(Socket peer) {
        ScheduledFuture<?> watchdog = null;
        try {
            // SO_TIMEOUT 只限制单次读。另给整次连接（含写出预览图）设上限。
            watchdog = timer.schedule(() -> release(peer), 15, TimeUnit.SECONDS);
            Reply reply;
            try { reply = receive(peer); }
            catch (HttpError e) { reply = new Reply(e.status); }
            catch (SocketTimeoutException e) { reply = new Reply(408); }
            catch (CharacterCodingException e) { reply = error(null, -32700, "请求须为 UTF-8 JSON"); }
            catch (RuntimeException e) { reply = new Reply(500); }
            if (!closed) reply.send(peer.getOutputStream());
        } catch (IOException | RejectedExecutionException e) {
            // 断开、超时或服务关闭后不重试，也不把传输异常发送给页面。
        } finally {
            if (watchdog != null) watchdog.cancel(false);
            release(peer);
            synchronized (this) { clients.remove(peer); }
        }
    }

    private static void readDeadline(Socket peer, long deadline) throws IOException {
        long left = deadline - System.nanoTime();
        if (left <= 0) throw new SocketTimeoutException();
        peer.setSoTimeout((int) (1 + left / 1000000));
    }

    private Reply receive(Socket peer) throws IOException, HttpError {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        InputStream in = new BufferedInputStream(peer.getInputStream()) {
            @Override public int read() throws IOException {
                if (pos == count) readDeadline(peer, deadline);
                return super.read();
            }
        };
        byte[] header = new byte[16384];
        int n = 0;
        while (true) {
            if (n == header.length) throw new HttpError(431);
            int c = in.read();
            if (c < 0 || c > 126 || c < 32 && c != '\r' && c != '\n' && c != '\t') throw new HttpError(400);
            header[n++] = (byte) c;
            if (n >= 4 && c == '\n' && header[n - 2] == '\r' && header[n - 3] == '\n' && header[n - 4] == '\r') break;
        }
        String[] lines = new String(header, 0, n - 4, StandardCharsets.US_ASCII).split("\r\n", -1);
        if (lines.length > 65) throw new HttpError(431);
        String[] start = lines[0].split(" ", -1);
        if (start.length != 3 || !start[2].equals("HTTP/1.1")) throw new HttpError(400);
        if (!start[1].equals("/mcp")) throw new HttpError(404);
        Map<String, String> fields = new HashMap<>();
        for (int i = 1; i < lines.length; i++) {
            String line = lines[i];
            int colon = line.indexOf(':');
            if (colon <= 0 || line.indexOf('\r') >= 0 || line.indexOf('\n') >= 0) throw new HttpError(400);
            String key = line.substring(0, colon).toLowerCase(Locale.ROOT);
            if (!HEADER.matcher(key).matches() || fields.put(key, line.substring(colon + 1).trim()) != null) throw new HttpError(400);
        }
        if (!("127.0.0.1:" + port()).equals(fields.get("host")) || fields.containsKey("origin")
                || fields.containsKey("referer") || fields.containsKey("sec-fetch-site")) throw new HttpError(403);
        String auth = fields.get("authorization");
        if (auth == null || !auth.regionMatches(true, 0, "Bearer ", 0, 7)
                || !MessageDigest.isEqual(bearer.getBytes(StandardCharsets.US_ASCII), auth.substring(7).getBytes(StandardCharsets.US_ASCII)))
            throw new HttpError(401);
        if (fields.containsKey("transfer-encoding") || fields.containsKey("content-encoding") || fields.containsKey("expect")
                || fields.containsKey("trailer") || fields.containsKey("upgrade")) throw new HttpError(400);
        String sid = fields.get("mcp-session-id"), version = fields.get("mcp-protocol-version"), len = fields.get("content-length");
        if (version != null && !supported(version)) throw new HttpError(400);
        if (start[0].equals("DELETE")) {
            if (len != null && !len.equals("0") || in.available() > 0) throw new HttpError(400);
            synchronized (this) {
                Session session = session(sid, version);
                sessions.remove(sid);
                session.end();
            }
            return new Reply(204);
        }
        if (!start[0].equals("POST")) throw new HttpError(405);
        if (len == null) throw new HttpError(411);
        if (!len.matches("[0-9]+")) throw new HttpError(400);
        if (len.length() > 7 || Integer.parseInt(len) > MAX_BODY) throw new HttpError(413);
        int length = Integer.parseInt(len);
        if (length == 0) throw new HttpError(400);
        if (!JSON.matcher(fields.getOrDefault("content-type", "")).matches()) throw new HttpError(415);
        if (!acceptsJson(fields.getOrDefault("accept", "*/*"))) throw new HttpError(406);
        byte[] payload = new byte[length];
        for (int offset = 0; offset < length;) {
            readDeadline(peer, deadline);
            int read = in.read(payload, offset, length - offset);
            if (read <= 0) throw new HttpError(400);
            offset += read;
        }
        if (in.available() > 0) throw new HttpError(400);
        if (deadline - System.nanoTime() <= 0) throw new HttpError(408);
        String body = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(payload)).toString();
        return dispatch(sid, version, body);
    }

    private static boolean acceptsJson(String accept) {
        for (String item : accept.split(",")) {
            String[] params = item.trim().toLowerCase(Locale.ROOT).split(";", -1);
            String type = params[0].trim();
            if (!type.equals("application/json") && !type.equals("application/*") && !type.equals("*/*")) continue;
            boolean allowed = true;
            for (int i = 1; i < params.length; i++) if (params[i].trim().matches("q=0(?:\\.0*)?")) allowed = false;
            if (allowed) return true;
        }
        return false;
    }

    private static boolean supported(String version) {
        return LATEST.equals(version) || "2025-06-18".equals(version) || LEGACY.equals(version);
    }

    private Session session(String sid, String version) throws HttpError {
        if (sid == null || sid.isEmpty()) throw new HttpError(400);
        Session session = sessions.get(sid);
        if (session == null || session.expired()) throw new HttpError(404);
        if (!session.version.equals(version == null ? LEGACY : version)) throw new HttpError(400);
        session.last = System.nanoTime();
        return session;
    }

    private static boolean validId(Object id) {
        if (id instanceof String) return ((String) id).length() <= 128;
        return id instanceof Long && (long) id >= -9007199254740991L && (long) id <= 9007199254740991L;
    }

    private static String prefix(Object id) {
        return "{\"jsonrpc\":\"2.0\",\"id\":" + (id instanceof String ? McpJson.quote((String) id) : String.valueOf(id));
    }

    private static Reply error(Object id, int code, String message) {
        return new Reply(code == -32700 || code == -32600 ? 400 : 200,
                prefix(id) + ",\"error\":{\"code\":" + code + ",\"message\":" + McpJson.quote(message) + "}}", null);
    }

    private static Reply result(Object id, String json) { return new Reply(200, prefix(id) + ",\"result\":" + json + "}", null); }
    private static Reply invalidParams(Object id) { return id == null ? new Reply(400) : error(id, -32602, "请求参数无效"); }

    private Reply initialize(Object id, String version, Obj params) throws HttpError {
        Object requested = params.get("protocolVersion"), info = params.get("clientInfo");
        if (!(requested instanceof String) || !((String) requested).matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")
                || !(params.get("capabilities") instanceof Obj) || !(info instanceof Obj)
                || !(((Obj) info).get("name") instanceof String) || !(((Obj) info).get("version") instanceof String)) return invalidParams(id);
        if (version != null && !version.equals(requested)) throw new HttpError(400);
        String selected = supported((String) requested) ? (String) requested : LATEST;
        Iterator<Session> it = sessions.values().iterator();
        while (it.hasNext()) {
            Session old = it.next();
            if (old.expired()) { it.remove(); old.end(); }
        }
        if (sessions.size() >= MAX_SESSIONS) throw new HttpError(429);
        Session current = new Session(secret(), selected);
        current.ids.add(id);
        sessions.put(current.id, current);
        String data = "{\"protocolVersion\":\"" + selected + "\",\"capabilities\":{\"tools\":{}},"
                + "\"serverInfo\":{\"name\":\"pawprint-p1\",\"version\":\"1.0\"}}";
        return new Reply(200, prefix(id) + ",\"result\":" + data + "}", current.id);
    }

    private Reply dispatch(String sid, String version, String body) throws HttpError {
        Object parsed;
        try { parsed = McpJson.parse(body, 16384); }
        catch (IllegalArgumentException e) { return error(null, -32700, "JSON 格式无效或结构过于复杂"); }
        if (!(parsed instanceof Obj)) return error(null, -32600, "仅支持单条 JSON-RPC 消息");
        Obj request = (Obj) parsed;
        Object id = request.get("id");
        if (!"2.0".equals(request.get("jsonrpc")) || !(request.get("method") instanceof String)
                || request.has("result") || request.has("error") || request.has("id") && !validId(id))
            return error(null, -32600, "JSON-RPC 请求无效");
        String method = (String) request.get("method");
        if (request.has("params") && !(request.get("params") instanceof Obj)) return invalidParams(id);
        Obj params = request.has("params") ? (Obj) request.get("params") : new Obj(0);
        if (params.has("_meta") && !(params.get("_meta") instanceof Obj)) return invalidParams(id);
        Call call;
        synchronized (this) {
            if (closed) throw new HttpError(503);
            if (method.equals("initialize")) {
                if (sid != null || id == null) throw new HttpError(400);
                return initialize(id, version, params);
            }
            Session s = session(sid, version);
            if (id == null) {
                if (method.equals("notifications/initialized")) s.ready = true;
                else if (method.equals("notifications/cancelled")) {
                    Object target = params.get("requestId");
                    if (!validId(target) || params.has("reason") && !(params.get("reason") instanceof String)) return new Reply(400);
                    Call pending = s.running.get(target);
                    if (pending != null) pending.stop();
                }
                return new Reply(202);
            }
            // 会话内不淘汰旧 ID；即使结果丢失，也不把重放变成第二次业务调用。
            if (s.ids.size() >= MAX_IDS) return error(id, -32000, "会话请求已达上限，请重新连接");
            if (!s.ids.add(id)) return error(id, -32600, "请求编号已使用，请先核对操作结果");
            if (method.equals("ping")) return result(id, "{}");
            if (!s.ready) return error(id, -32002, "请先完成初始化通知");
            if (method.equals("tools/list")) return params.has("cursor") ? invalidParams(id) : result(id, tools);
            if (!method.equals("tools/call")) return error(id, -32601, "不支持此方法");
            Object name = params.get("name"), args = params.get("arguments");
            if (!(name instanceof String) || !names.contains(name) || params.has("arguments") && !(args instanceof Obj)) return invalidParams(id);
            call = new Call(s, handler, (String) name, args == null ? "{}" : ((Obj) args).raw(body));
            s.running.put(id, call);
        }
        return invoke(id, call);
    }

    private Reply invoke(Object id, Call call) {
        try {
            workers.execute(call.task);
            String value = call.task.get(call.remainingMillis(), TimeUnit.MILLISECONDS);
            if (call.stopped || call.owner.ended) throw new CancellationException();
            if (call.deadline - System.nanoTime() <= 0) throw new TimeoutException();
            Object parsed = bounded(value) ? McpJson.parse(value, 65536) : null;
            if (!(parsed instanceof Obj) || !(((Obj) parsed).get("ok") instanceof Boolean)) throw new IllegalArgumentException();
            boolean ok = Boolean.TRUE.equals(((Obj) parsed).get("ok"));
            return result(id, "{\"content\":[{\"type\":\"text\",\"text\":" + McpJson.quote(value) + "}],\"isError\":" + !ok + "}");
        } catch (RejectedExecutionException busy) {
            return error(id, -32000, "工具正忙，本次请求未执行");
        } catch (TimeoutException timeout) {
            return error(id, -32001, "操作超时，请在手机上核对结果，不要重复提交");
        } catch (CancellationException | InterruptedException cancelled) {
            return error(id, -32800, "操作已取消，已交接的结果请在手机上核对");
        } catch (ExecutionException | IllegalArgumentException failure) {
            return error(id, -32603, "工具结果不可用，请在手机上核对");
        } finally {
            call.stop();
            synchronized (this) { call.owner.running.remove(id); }
        }
    }
}
