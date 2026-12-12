package ua.vtc.rozklad.core.classroom.internal.gateway;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.PublicKey;
import java.security.Signature;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * A local HTTP server playing Google for the provider tests: the OAuth token endpoint ({@code POST /token}, JWT
 * bearer grant: the assertion's RS256 signature is verified with the service account's public key) and the parts of
 * Classroom REST v1 the module calls, with Google's response shapes and canonical errors
 * ({@code {"error": {"code", "message", "status"}}}). Courses live in memory; a token is {@code token:<user>}, so
 * every call knows whom it acts for. Requests are recorded for assertions; a planned failure answers the next call
 * of a path prefix with a status.
 */
final class FakeGoogle implements AutoCloseable {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final HttpServer server;
    private final PublicKey serviceAccountKey;
    final List<String> requests = new CopyOnWriteArrayList<>();
    final List<JsonNode> assertions = new CopyOnWriteArrayList<>();
    final AtomicInteger tokenCalls = new AtomicInteger();
    /** Courses by id; aliases point at ids. */
    private final Map<String, ObjectNode> courses = new ConcurrentHashMap<>();
    private final Map<String, String> aliases = new ConcurrentHashMap<>();
    private final Map<String, List<String>> teachers = new ConcurrentHashMap<>();
    private final Map<String, String> invitations = new ConcurrentHashMap<>();
    private final Map<String, int[]> failures = new ConcurrentHashMap<>();
    private final Map<String, String> failureStatus = new ConcurrentHashMap<>();
    /** Users that are domain admins (may add teachers directly). */
    final List<String> admins = new CopyOnWriteArrayList<>();
    private final AtomicInteger ids = new AtomicInteger(1000);

    FakeGoogle(PublicKey serviceAccountKey) throws IOException {
        this.serviceAccountKey = serviceAccountKey;
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", this::handle);
        server.start();
    }

    String url() {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    /**
     * The next request whose «METHOD path» starts with {@code prefix} answers {@code status} with Google's canonical
     * {@code google} status, or with a non-JSON proxy page when it is {@code null}.
     */
    void failNext(String prefix, int status, String google) {
        failures.put(prefix, new int[] {status});
        failureStatus.put(prefix, google == null ? "" : google);
    }

    /** A course the user teaches that the system did not create. */
    String existingCourse(String owner, String name, String state) {
        ObjectNode course = course(String.valueOf(ids.incrementAndGet()), name, owner, state);
        teachers.computeIfAbsent(course.path("id").asString(), id -> new CopyOnWriteArrayList<>()).add(owner);
        return course.path("id").asString();
    }

    boolean isTeacher(String courseId, String user) {
        return teachers.getOrDefault(courseId, List.of()).contains(user);
    }

    boolean isInvited(String courseId, String user) {
        return courseId.equals(invitations.get(user));
    }

    @Override
    public void close() {
        server.stop(0);
    }

    private void handle(HttpExchange exchange) throws IOException {
        String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        String method = exchange.getRequestMethod();
        URI uri = exchange.getRequestURI();
        String line = method + " " + uri.getRawPath() + (uri.getRawQuery() == null ? "" : "?" + uri.getRawQuery());
        requests.add(line + " " + exchange.getRequestHeaders().getFirst("Authorization") + " " + body);
        for (Map.Entry<String, int[]> failure : failures.entrySet()) {
            if (line.startsWith(failure.getKey())) {
                failures.remove(failure.getKey());
                String google = failureStatus.remove(failure.getKey());
                error(exchange, failure.getValue()[0], google.isEmpty() ? null : google);
                return;
            }
        }
        try {
            if (uri.getPath().equals("/token")) {
                token(exchange, body);
                return;
            }
            String user = user(exchange);
            if (user == null) {
                error(exchange, 401, "UNAUTHENTICATED");
                return;
            }
            String path = uri.getRawPath();
            if (method.equals("POST") && path.equals("/v1/courses")) {
                create(exchange, user, JSON.readTree(body));
            } else if (method.equals("GET") && path.equals("/v1/courses")) {
                list(exchange, user, uri.getRawQuery());
            } else if (method.equals("GET") && path.startsWith("/v1/courses/")) {
                get(exchange, user, URLDecoder.decode(path.substring("/v1/courses/".length()),
                        StandardCharsets.UTF_8));
            } else if (method.equals("POST") && path.matches("/v1/courses/[^/]+/teachers")) {
                addTeacher(exchange, user, URLDecoder.decode(path.split("/")[3], StandardCharsets.UTF_8),
                        JSON.readTree(body));
            } else if (method.equals("POST") && path.equals("/v1/invitations")) {
                invite(exchange, user, JSON.readTree(body));
            } else {
                error(exchange, 404, "NOT_FOUND");
            }
        } catch (RuntimeException e) {
            error(exchange, 500, "INTERNAL");
        }
    }

    private void token(HttpExchange exchange, String form) throws IOException {
        tokenCalls.incrementAndGet();
        Map<String, String> fields = new ConcurrentHashMap<>();
        for (String pair : form.split("&")) {
            String[] kv = pair.split("=", 2);
            fields.put(URLDecoder.decode(kv[0], StandardCharsets.UTF_8),
                    kv.length > 1 ? URLDecoder.decode(kv[1], StandardCharsets.UTF_8) : "");
        }
        if (!ServiceAccountTokens.GRANT_TYPE.equals(fields.get("grant_type"))) {
            json(exchange, 400, "{\"error\":\"unsupported_grant_type\"}");
            return;
        }
        String[] jwt = fields.getOrDefault("assertion", "").split("\\.");
        try {
            Signature signature = Signature.getInstance("SHA256withRSA");
            signature.initVerify(serviceAccountKey);
            signature.update((jwt[0] + "." + jwt[1]).getBytes(StandardCharsets.US_ASCII));
            if (!signature.verify(Base64.getUrlDecoder().decode(jwt[2]))) {
                json(exchange, 400, "{\"error\":\"invalid_grant\",\"error_description\":\"Invalid JWT Signature.\"}");
                return;
            }
        } catch (Exception e) {
            json(exchange, 400, "{\"error\":\"invalid_grant\",\"error_description\":\"Invalid JWT Signature.\"}");
            return;
        }
        JsonNode header = JSON.readTree(Base64.getUrlDecoder().decode(jwt[0]));
        JsonNode claims = JSON.readTree(Base64.getUrlDecoder().decode(jwt[1]));
        ObjectNode recorded = JSON.createObjectNode();
        recorded.set("header", header);
        recorded.set("claims", claims);
        assertions.add(recorded);
        String subject = claims.path("sub").asString();
        if (subject.startsWith("nobody@")) {
            json(exchange, 400, "{\"error\":\"invalid_grant\",\"error_description\":\"Invalid email or User ID\"}");
            return;
        }
        json(exchange, 200, "{\"access_token\":\"token:" + subject + "\",\"scope\":\""
                + claims.path("scope").asString() + "\",\"token_type\":\"Bearer\",\"expires_in\":3600}");
    }

    private void create(HttpExchange exchange, String user, JsonNode body) throws IOException {
        String alias = body.path("id").asString(null);
        if (alias != null && aliases.containsKey(alias)) {
            error(exchange, 409, "ALREADY_EXISTS");
            return;
        }
        if (!"me".equals(body.path("ownerId").asString())) {
            error(exchange, 403, "PERMISSION_DENIED");
            return;
        }
        String state = body.path("courseState").asString("PROVISIONED");
        ObjectNode course = course(String.valueOf(ids.incrementAndGet()), body.path("name").asString(), user, state);
        if (body.has("section")) {
            course.put("section", body.path("section").asString());
        }
        if (alias != null) {
            aliases.put(alias, course.path("id").asString());
        }
        teachers.computeIfAbsent(course.path("id").asString(), id -> new CopyOnWriteArrayList<>()).add(user);
        json(exchange, 200, JSON.writeValueAsString(course));
    }

    private void get(HttpExchange exchange, String user, String idOrAlias) throws IOException {
        String id = aliases.getOrDefault(idOrAlias, idOrAlias);
        ObjectNode course = courses.get(id);
        if (course == null) {
            error(exchange, 404, "NOT_FOUND");
            return;
        }
        if (!isTeacher(id, user)) {
            error(exchange, 403, "PERMISSION_DENIED");
            return;
        }
        json(exchange, 200, JSON.writeValueAsString(course));
    }

    private void list(HttpExchange exchange, String user, String query) throws IOException {
        if (query == null || !query.contains("teacherId=me")) {
            error(exchange, 400, "INVALID_ARGUMENT");
            return;
        }
        List<ObjectNode> mine = new ArrayList<>();
        courses.forEach((id, course) -> {
            if (isTeacher(id, user) && query.contains("courseStates=" + course.path("courseState").asString())) {
                mine.add(course);
            }
        });
        mine.sort((a, b) -> a.path("id").asString().compareTo(b.path("id").asString()));
        // по одному курсу на сторінку: клієнт мусить іти за nextPageToken
        int page = query.contains("pageToken=") ? Integer.parseInt(query.replaceAll(".*pageToken=(\\d+).*", "$1"))
                : 0;
        ObjectNode answer = JSON.createObjectNode();
        ArrayNode list = answer.putArray("courses");
        if (page < mine.size()) {
            list.add(mine.get(page));
        }
        if (page + 1 < mine.size()) {
            answer.put("nextPageToken", String.valueOf(page + 1));
        }
        json(exchange, 200, JSON.writeValueAsString(answer));
    }

    private void addTeacher(HttpExchange exchange, String user, String courseId, JsonNode body) throws IOException {
        String id = aliases.getOrDefault(courseId, courseId);
        if (!courses.containsKey(id)) {
            error(exchange, 404, "NOT_FOUND");
            return;
        }
        if (!admins.contains(user)) {
            error(exchange, 403, "PERMISSION_DENIED");
            return;
        }
        String teacher = body.path("userId").asString();
        List<String> list = teachers.computeIfAbsent(id, key -> new CopyOnWriteArrayList<>());
        if (list.contains(teacher)) {
            error(exchange, 409, "ALREADY_EXISTS");
            return;
        }
        list.add(teacher);
        json(exchange, 200, "{\"courseId\":\"" + id + "\",\"userId\":\"" + teacher + "\"}");
    }

    private void invite(HttpExchange exchange, String user, JsonNode body) throws IOException {
        String courseId = body.path("courseId").asString();
        if (!courses.containsKey(courseId)) {
            error(exchange, 404, "NOT_FOUND");
            return;
        }
        if (!isTeacher(courseId, user)) {
            error(exchange, 403, "PERMISSION_DENIED");
            return;
        }
        String invited = body.path("userId").asString();
        if (!"TEACHER".equals(body.path("role").asString())) {
            error(exchange, 400, "INVALID_ARGUMENT");
            return;
        }
        if (courseId.equals(invitations.get(invited))) {
            error(exchange, 409, "ALREADY_EXISTS");
            return;
        }
        invitations.put(invited, courseId);
        json(exchange, 200, "{\"id\":\"inv-" + ids.incrementAndGet() + "\",\"userId\":\"" + invited
                + "\",\"courseId\":\"" + courseId + "\",\"role\":\"TEACHER\"}");
    }

    private ObjectNode course(String id, String name, String owner, String state) {
        ObjectNode course = JSON.createObjectNode();
        course.put("id", id);
        course.put("name", name);
        course.put("ownerId", "1" + Math.abs(owner.hashCode()));
        course.put("creationTime", "2026-11-20T08:00:00.000Z");
        course.put("updateTime", "2026-11-20T08:00:00.000Z");
        course.put("courseState", state);
        if ("ACTIVE".equals(state)) {
            course.put("enrollmentCode", "k" + id.substring(id.length() - 3) + "xyz");
        }
        course.put("alternateLink", "https://classroom.google.com/c/" + Base64.getUrlEncoder().withoutPadding()
                .encodeToString(id.getBytes(StandardCharsets.US_ASCII)));
        course.put("teacherGroupEmail", "teachers_" + id + "@groups.test");
        course.put("courseGroupEmail", "course_" + id + "@groups.test");
        course.put("guardiansEnabled", false);
        courses.put(id, course);
        return course;
    }

    private static String user(HttpExchange exchange) {
        String authorization = exchange.getRequestHeaders().getFirst("Authorization");
        if (authorization == null || !authorization.startsWith("Bearer token:")) {
            return null;
        }
        return authorization.substring("Bearer token:".length());
    }

    private static void error(HttpExchange exchange, int status, String google) throws IOException {
        json(exchange, status, google == null ? "<html>proxy error</html>"
                : "{\"error\":{\"code\":" + status + ",\"message\":\"Requested entity: someone@college.test\","
                        + "\"status\":\"" + google + "\"}}");
    }

    private static void json(HttpExchange exchange, int status, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json; charset=UTF-8");
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
        exchange.close();
    }
}
