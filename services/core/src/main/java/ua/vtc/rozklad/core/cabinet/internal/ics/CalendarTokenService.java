package ua.vtc.rozklad.core.cabinet.internal.ics;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.cabinet.internal.CabinetProblems;
import ua.vtc.rozklad.core.shared.domain.Ids;

/**
 * The secret address of a student's calendar ({@code cabinet_feed_token}, V2_500). The token is 32 random bytes in
 * base64url (43 characters, 256 bits) and the only secret of the address; the database keeps its SHA-256 only. One
 * token per student: issuing a new one replaces the old, which stops working at once. Writes honour an optional
 * {@code If-Match} with the row's version (a stale one is 409 {@value CabinetProblems#CALENDAR_TOKEN_CHANGED}).
 */
@Service
public class CalendarTokenService {

    /** Path of the feed for a token; the web prefixes its origin. */
    public static final String FEED_PATH = "/api/public/ics/%s.ics";

    static final Pattern TOKEN = Pattern.compile("[A-Za-z0-9_-]{43}");
    private static final int TOKEN_BYTES = 32;
    private static final SecureRandom RANDOM = new SecureRandom();

    private static final String READ =
            "SELECT version, updated_at FROM cabinet_feed_token WHERE student_id = :student";
    private static final String INSERT = """
            INSERT INTO cabinet_feed_token (id, student_id, token_hash, created_at, updated_at, version)
            VALUES (:id, :student, :hash, :now, :now, 0)
            """;
    private static final String ROTATE = """
            UPDATE cabinet_feed_token SET token_hash = :hash, updated_at = :now, version = version + 1
            WHERE student_id = :student AND version = :version
            """;
    private static final String DELETE = "DELETE FROM cabinet_feed_token WHERE student_id = :student";
    private static final String RESOLVE = """
            SELECT t.student_id FROM cabinet_feed_token t
            JOIN student s ON s.id = t.student_id
            WHERE t.token_hash = :hash AND s.account_disabled_by IS NULL
            """;

    private final EntityManager entityManager;
    private final Clock clock;

    CalendarTokenService(EntityManager entityManager, Clock clock) {
        this.entityManager = entityManager;
        this.clock = clock;
    }

    /** Whether the student has a calendar address, and since when. One statement. */
    @Transactional(readOnly = true)
    public TokenState state(UUID studentId) {
        return current(studentId).map(row -> new TokenState(true, row.issuedAt(), row.version()))
                .orElseGet(() -> new TokenState(false, null, null));
    }

    /**
     * A new address: the first one, or a replacement of the current one.
     *
     * @param expectedVersion the version the client saw ({@code null}: no check)
     * @throws org.springframework.web.ErrorResponseException 409 when {@code expectedVersion} is stale (including a
     *                                                        version given while no address exists)
     */
    @Transactional
    public IssuedToken issue(UUID studentId, Long expectedVersion) {
        String token = newToken();
        Timestamp now = Timestamp.from(clock.instant());
        Optional<Row> row = current(studentId);
        long version;
        if (row.isEmpty()) {
            if (expectedVersion != null) {
                throw CabinetProblems.calendarTokenChanged();
            }
            entityManager.createNativeQuery(INSERT)
                    .setParameter("id", Ids.newId())
                    .setParameter("student", studentId)
                    .setParameter("hash", hash(token))
                    .setParameter("now", now)
                    .executeUpdate();
            version = 0;
        } else {
            long current = row.get().version();
            if (expectedVersion != null && expectedVersion != current) {
                throw CabinetProblems.calendarTokenChanged();
            }
            int updated = entityManager.createNativeQuery(ROTATE)
                    .setParameter("hash", hash(token))
                    .setParameter("now", now)
                    .setParameter("student", studentId)
                    .setParameter("version", current)
                    .executeUpdate();
            if (updated == 0) {
                throw CabinetProblems.calendarTokenChanged();
            }
            version = current + 1;
        }
        return new IssuedToken(token, FEED_PATH.formatted(token), now.toInstant(), version);
    }

    /**
     * Switches the address off; nothing to do when there is none.
     *
     * @throws org.springframework.web.ErrorResponseException 409 when {@code expectedVersion} is stale
     */
    @Transactional
    public void revoke(UUID studentId, Long expectedVersion) {
        Optional<Row> row = current(studentId);
        if (row.isEmpty()) {
            return;
        }
        if (expectedVersion != null && expectedVersion != row.get().version()) {
            throw CabinetProblems.calendarTokenChanged();
        }
        entityManager.createNativeQuery(DELETE).setParameter("student", studentId).executeUpdate();
    }

    /**
     * The student behind a token; empty for a malformed, unknown, replaced or revoked token and for a student whose
     * account an admin or the lifecycle switched off.
     */
    @Transactional(readOnly = true)
    public Optional<UUID> resolve(String token) {
        if (token == null || !TOKEN.matcher(token).matches()) {
            return Optional.empty();
        }
        @SuppressWarnings("unchecked")
        List<Object> rows = entityManager.createNativeQuery(RESOLVE)
                .setParameter("hash", hash(token))
                .getResultList();
        return rows.stream().findFirst().map(UUID.class::cast);
    }

    static String newToken() {
        byte[] bytes = new byte[TOKEN_BYTES];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    static String hash(String token) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.US_ASCII));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is required by the JVM", impossible);
        }
    }

    private Optional<Row> current(UUID studentId) {
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery(READ, Tuple.class)
                .setParameter("student", studentId)
                .getResultList();
        return rows.stream().findFirst().map(row -> new Row(((Number) row.get("version")).longValue(),
                instant(row.get("updated_at"))));
    }

    private static Instant instant(Object value) {
        return value instanceof Timestamp timestamp ? timestamp.toInstant()
                : value instanceof java.time.OffsetDateTime offset ? offset.toInstant() : (Instant) value;
    }

    private record Row(long version, Instant issuedAt) {
    }

    /** {@code GET /api/student/me/calendar-token}: {@code issuedAt} and {@code version} are null when inactive. */
    public record TokenState(boolean active, Instant issuedAt, Long version) {
    }

    /** A freshly issued address: shown once, the server cannot show the token again. */
    public record IssuedToken(String token, String path, Instant issuedAt, long version) {
    }
}
