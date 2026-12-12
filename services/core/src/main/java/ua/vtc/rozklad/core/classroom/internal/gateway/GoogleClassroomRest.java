package ua.vtc.rozklad.core.classroom.internal.gateway;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.function.Consumer;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.classroom.ClassroomLink.Course;
import ua.vtc.rozklad.core.classroom.CourseState;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGatewayException.Reason;

/**
 * The Classroom REST API v1 calls the module makes, with an access token the provider got (checked against the
 * reference at developers.google.com/workspace/classroom/reference/rest, 2026-12):
 * <ul>
 *   <li>{@code POST /v1/courses} with a {@code Course} body; the alias goes in {@code id} and an existing alias is
 *       409 {@code ALREADY_EXISTS}; {@code courseState} defaults to {@code PROVISIONED}, so it is sent as
 *       {@code ACTIVE}; {@code enrollmentCode} and {@code alternateLink} are read-only (answered, never sent).
 *       Scope {@code classroom.courses}.</li>
 *   <li>{@code GET /v1/courses/{id}}: {@code id} is the Classroom id or an alias.</li>
 *   <li>{@code GET /v1/courses?teacherId=me&courseStates=ACTIVE&courseStates=PROVISIONED&pageToken=…}:
 *       {@code courses[]} and {@code nextPageToken} (empty at the end).</li>
 *   <li>{@code POST /v1/courses/{courseId}/teachers} with {@code {"userId": email}}: domain admins only; 409
 *       {@code ALREADY_EXISTS} when the user is already a member. Scope {@code classroom.rosters}.</li>
 *   <li>{@code POST /v1/invitations} with {@code {"userId": email, "courseId": id, "role": "TEACHER"}}: everyone
 *       else; 409 when the invitation exists. Scope {@code classroom.rosters}.</li>
 * </ul>
 * Errors are Google's JSON {@code {"error": {"code", "message", "status"}}}; only the status and the code are kept.
 */
public class GoogleClassroomRest {

    /** Scopes of every call above. */
    public static final List<String> SCOPES = List.of(
            "https://www.googleapis.com/auth/classroom.courses",
            "https://www.googleapis.com/auth/classroom.rosters");

    private static final Logger log = LoggerFactory.getLogger(GoogleClassroomRest.class);
    /** Pages of {@code courses.list} read at most (Google picks the page size): a teacher has far fewer courses. */
    static final int MAX_PAGES = 20;

    private final RestClient classroom;
    private final JsonMapper json;

    public GoogleClassroomRest(RestClient classroom, JsonMapper json) {
        this.classroom = Objects.requireNonNull(classroom, "classroom");
        this.json = Objects.requireNonNull(json, "json");
    }

    public Course create(String token, ClassroomGateway.CourseDraft draft) {
        ObjectNode body = json.createObjectNode();
        body.put("id", draft.alias());
        body.put("name", draft.name());
        if (draft.section() != null && !draft.section().isBlank()) {
            body.put("section", draft.section());
        }
        body.put("ownerId", "me");
        body.put("courseState", "ACTIVE");
        return course(call("courses.create", () -> classroom.post().uri("/v1/courses")
                .headers(bearer(token))
                .contentType(MediaType.APPLICATION_JSON)
                .body(json.writeValueAsString(body))
                .retrieve()
                .body(String.class)));
    }

    /** The alias' «:» is percent-encoded in the path (as Google's client libraries do), never a custom verb. */
    public Course get(String token, String idOrAlias) {
        Objects.requireNonNull(idOrAlias, "idOrAlias");
        return course(call("courses.get", () -> classroom.get().uri("/v1/courses/{id}", idOrAlias)
                .headers(bearer(token))
                .retrieve()
                .body(String.class)));
    }

    public List<Course> teacherCourses(String token) {
        List<Course> courses = new ArrayList<>();
        String pageToken = null;
        for (int page = 0; page < MAX_PAGES; page++) {
            String next = pageToken;
            JsonNode answer = parse(call("courses.list", () -> classroom.get()
                    .uri(uri -> {
                        uri.path("/v1/courses").queryParam("teacherId", "me")
                                .queryParam("courseStates", "ACTIVE")
                                .queryParam("courseStates", "PROVISIONED");
                        if (next != null) {
                            uri.queryParam("pageToken", next);
                        }
                        return uri.build();
                    })
                    .headers(bearer(token))
                    .retrieve()
                    .body(String.class)));
            for (JsonNode node : answer.path("courses")) {
                courses.add(course(node));
            }
            pageToken = text(answer, "nextPageToken");
            if (pageToken == null) {
                return courses;
            }
        }
        log.warn("courses.list returned more than {} pages: the rest is not shown", MAX_PAGES);
        return courses;
    }

    /** {@code courses.teachers.create}; a member already is fine. */
    public void addTeacher(String token, String courseId, String email) {
        ObjectNode body = json.createObjectNode();
        body.put("userId", email);
        try {
            call("courses.teachers.create", () -> classroom.post()
                    .uri("/v1/courses/{courseId}/teachers", courseId)
                    .headers(bearer(token))
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(json.writeValueAsString(body))
                    .retrieve()
                    .body(String.class));
        } catch (ClassroomGatewayException e) {
            if (e.reason() != Reason.ALREADY_EXISTS) {
                throw e;
            }
        }
    }

    /** {@code invitations.create} as a TEACHER; an existing invitation is fine. */
    public void inviteTeacher(String token, String courseId, String email) {
        ObjectNode body = json.createObjectNode();
        body.put("userId", email);
        body.put("courseId", courseId);
        body.put("role", "TEACHER");
        try {
            call("invitations.create", () -> classroom.post().uri("/v1/invitations")
                    .headers(bearer(token))
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(json.writeValueAsString(body))
                    .retrieve()
                    .body(String.class));
        } catch (ClassroomGatewayException e) {
            if (e.reason() != Reason.ALREADY_EXISTS) {
                throw e;
            }
        }
    }

    private static Consumer<HttpHeaders> bearer(String token) {
        Objects.requireNonNull(token, "token");
        return headers -> {
            headers.setBearerAuth(token);
            headers.setAccept(List.of(MediaType.APPLICATION_JSON));
        };
    }

    private String call(String operation, Supplier<String> request) {
        try {
            return request.get();
        } catch (RestClientResponseException e) {
            throw failure(operation, e.getStatusCode().value(), e.getResponseBodyAsString());
        } catch (ResourceAccessException e) {
            log.warn("Google Classroom {} is unreachable: {}", operation, e.getClass().getSimpleName());
            throw new ClassroomGatewayException(Reason.UNAVAILABLE, 0, operation + " unreachable", e);
        } catch (RestClientException e) {
            log.warn("Google Classroom {} failed: {}", operation, e.getClass().getSimpleName());
            throw new ClassroomGatewayException(Reason.UNAVAILABLE, 0, operation + " failed", e);
        }
    }

    /** Google's canonical status first, the HTTP status when the body has none. */
    ClassroomGatewayException failure(String operation, int status, String body) {
        String googleStatus = null;
        try {
            googleStatus = text(json.readTree(body == null ? "" : body).path("error"), "status");
        } catch (JacksonException notJson) {
            // тіло не JSON (проксі, HTML): лишається HTTP-статус
        }
        Reason reason = reason(status, googleStatus);
        if (reason == Reason.ALREADY_EXISTS) {
            log.debug("Google Classroom {} answered {} {}", operation, status, googleStatus);
        } else {
            log.warn("Google Classroom {} answered {} {}", operation, status, googleStatus);
        }
        return new ClassroomGatewayException(reason, status,
                operation + " answered " + status + (googleStatus == null ? "" : " " + googleStatus));
    }

    static Reason reason(int status, String googleStatus) {
        if (googleStatus != null) {
            switch (googleStatus) {
                case "ALREADY_EXISTS" -> {
                    return Reason.ALREADY_EXISTS;
                }
                case "NOT_FOUND" -> {
                    return Reason.NOT_FOUND;
                }
                case "PERMISSION_DENIED" -> {
                    return Reason.PERMISSION_DENIED;
                }
                case "FAILED_PRECONDITION" -> {
                    return Reason.FAILED_PRECONDITION;
                }
                case "RESOURCE_EXHAUSTED" -> {
                    return Reason.RATE_LIMITED;
                }
                case "UNAUTHENTICATED" -> {
                    return Reason.UNAUTHORIZED;
                }
                case "UNAVAILABLE", "INTERNAL", "DEADLINE_EXCEEDED" -> {
                    return Reason.UNAVAILABLE;
                }
                default -> {
                    // інший статус: за HTTP-кодом нижче
                }
            }
        }
        return switch (status) {
            case 401 -> Reason.UNAUTHORIZED;
            case 403 -> Reason.PERMISSION_DENIED;
            case 404 -> Reason.NOT_FOUND;
            case 409 -> Reason.ALREADY_EXISTS;
            case 429 -> Reason.RATE_LIMITED;
            default -> status >= 500 ? Reason.UNAVAILABLE : Reason.INVALID;
        };
    }

    private JsonNode parse(String body) {
        try {
            return json.readTree(body == null || body.isBlank() ? "{}" : body);
        } catch (JacksonException e) {
            throw new ClassroomGatewayException(Reason.UNAVAILABLE, 200, "Google answered something that is not JSON",
                    e);
        }
    }

    private Course course(String body) {
        return course(parse(body));
    }

    private static Course course(JsonNode node) {
        String id = text(node, "id");
        if (id == null) {
            throw new ClassroomGatewayException(Reason.UNAVAILABLE, 200, "Google answered a course without an id");
        }
        return new Course(id, text(node, "name"), text(node, "enrollmentCode"), text(node, "alternateLink"),
                CourseState.fromGoogle(text(node, "courseState")));
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.path(field);
        if (!value.isString()) {
            return null;
        }
        String text = value.asString();
        return text.isBlank() ? null : text;
    }
}
