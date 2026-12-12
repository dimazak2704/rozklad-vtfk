package ua.vtc.rozklad.core.classroom.internal.gateway;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import ua.vtc.rozklad.core.classroom.ClassroomLink.Course;
import ua.vtc.rozklad.core.classroom.ClassroomProvider;
import ua.vtc.rozklad.core.classroom.CourseState;
import ua.vtc.rozklad.core.classroom.CuratorState;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGatewayException.Reason;

/**
 * Provider {@code fake} («демо-Classroom»): the stand and the tests, no Google at all. Course ids (12 digits) and
 * enrolment codes (7 lowercase letters and digits) come from a hash of the alias, so the same gradebook always gets
 * the same demo class, also after a restart. Courses created since the start live in memory: a second create with
 * the same alias answers {@code ALREADY_EXISTS}, as Google does. Every account also «teaches» two demo courses the
 * system did not create, so «Прив'язати наявний» can be shown. Curators are «added» directly.
 * <p>
 * {@link #failNext} makes the next create of an alias fail with a reason: the integration tests use it for partial
 * failures and throttling (production never runs this provider).
 */
public class FakeClassroomGateway implements ClassroomGateway {

    /** Classroom codes use lowercase letters and digits; the look-alike ones are left out. */
    private static final String CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
    private static final String LINK = "https://classroom.google.com/c/";
    private static final List<String> DEMO_COURSES = List.of("Демо-клас: консультації", "Демо-клас: гурток");

    /** Courses created through this provider, by alias. */
    private final Map<String, Course> byAlias = new ConcurrentHashMap<>();
    /** Who created each course (the alias' owner), by course id. */
    private final Map<String, UUID> owners = new ConcurrentHashMap<>();
    private final Map<String, Reason> failures = new ConcurrentHashMap<>();

    @Override
    public ClassroomProvider provider() {
        return ClassroomProvider.FAKE;
    }

    @Override
    public Course create(Actor actor, CourseDraft draft) {
        Reason failure = failures.remove(draft.alias());
        if (failure != null) {
            throw new ClassroomGatewayException(failure, statusOf(failure), "fake courses.create: " + failure);
        }
        Course course = new Course(courseId(draft.alias()), draft.name(), code(draft.alias()),
                link(courseId(draft.alias())), CourseState.ACTIVE);
        Course existing = byAlias.putIfAbsent(draft.alias(), course);
        if (existing != null) {
            throw new ClassroomGatewayException(Reason.ALREADY_EXISTS, 409, "fake courses.create: alias exists");
        }
        if (actor != null && actor.accountId() != null) {
            owners.put(course.id(), actor.accountId());
        }
        return course;
    }

    @Override
    public Course get(Actor actor, String idOrAlias) {
        Objects.requireNonNull(idOrAlias, "idOrAlias");
        Course course = byAlias.get(idOrAlias);
        if (course != null) {
            return course;
        }
        for (Course created : byAlias.values()) {
            if (created.id().equals(idOrAlias)) {
                return created;
            }
        }
        for (Course demo : demoCourses(actor)) {
            if (demo.id().equals(idOrAlias)) {
                return demo;
            }
        }
        throw new ClassroomGatewayException(Reason.NOT_FOUND, 404, "fake courses.get: no such course");
    }

    @Override
    public List<Course> teacherCourses(Actor actor) {
        List<Course> courses = new ArrayList<>(demoCourses(actor));
        UUID account = actor == null ? null : actor.accountId();
        byAlias.values().stream()
                .filter(course -> account != null && account.equals(owners.get(course.id())))
                .forEach(courses::add);
        courses.sort(Comparator.comparing(Course::name));
        return courses;
    }

    @Override
    public CuratorState addCoTeacher(Actor actor, String courseId, String email) {
        Objects.requireNonNull(courseId, "courseId");
        Objects.requireNonNull(email, "email");
        return CuratorState.ADDED;
    }

    /** The next create of {@code alias} fails with {@code reason} (tests and demos only). */
    public void failNext(String alias, Reason reason) {
        failures.put(Objects.requireNonNull(alias, "alias"), Objects.requireNonNull(reason, "reason"));
    }

    /** Forgets every course created since the start and every planned failure (tests only). */
    public void reset() {
        byAlias.clear();
        owners.clear();
        failures.clear();
    }

    private static List<Course> demoCourses(Actor actor) {
        if (actor == null || actor.accountId() == null) {
            return List.of();
        }
        List<Course> demo = new ArrayList<>();
        for (int i = 0; i < DEMO_COURSES.size(); i++) {
            String seed = "demo:" + actor.accountId() + ":" + i;
            demo.add(new Course(courseId(seed), DEMO_COURSES.get(i), code(seed), link(courseId(seed)),
                    CourseState.ACTIVE));
        }
        return demo;
    }

    static String courseId(String seed) {
        byte[] hash = sha256(seed);
        long value = 0;
        for (int i = 0; i < 8; i++) {
            value = (value << 8) | (hash[i] & 0xff);
        }
        // 12 цифр, перша не нуль: схоже на справжні id класів
        return String.valueOf(100_000_000_000L + Math.floorMod(value, 900_000_000_000L));
    }

    static String code(String seed) {
        byte[] hash = sha256("code:" + seed);
        StringBuilder code = new StringBuilder(7);
        for (int i = 0; i < 7; i++) {
            code.append(CODE_ALPHABET.charAt((hash[i] & 0xff) % CODE_ALPHABET.length()));
        }
        return code.toString();
    }

    private static String link(String courseId) {
        return LINK + Base64.getUrlEncoder().withoutPadding()
                .encodeToString(courseId.getBytes(StandardCharsets.US_ASCII));
    }

    private static int statusOf(Reason reason) {
        return switch (reason) {
            case ALREADY_EXISTS -> 409;
            case NOT_FOUND -> 404;
            case PERMISSION_DENIED -> 403;
            case RATE_LIMITED -> 429;
            case UNAVAILABLE -> 503;
            case UNAUTHORIZED -> 401;
            default -> 400;
        };
    }

    private static byte[] sha256(String value) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is missing", e);
        }
    }
}
