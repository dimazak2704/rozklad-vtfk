package ua.vtc.rozklad.core.journal.internal.notify;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.journal.internal.notify.PendingDtos.DisciplineDto;
import ua.vtc.rozklad.core.journal.internal.notify.PendingDtos.GroupDto;
import ua.vtc.rozklad.core.journal.internal.notify.PendingDtos.PendingPairDto;
import ua.vtc.rozklad.core.journal.internal.notify.PendingDtos.PendingPairsDto;
import ua.vtc.rozklad.core.journal.internal.notify.PendingDtos.TeacherDto;
import ua.vtc.rozklad.core.settings.SettingsService;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.time.TimeConfig;

/**
 * Pairs that ended and still wait for the roll call (ROADMAP 3-3a, J-11), for notification's reminders: ACTIVE
 * LESSON columns without any cell (the rule of {@code JournalQueries.pendingAttendance}) whose pair ended between
 * {@code since} and now, taught by a teacher with a sign-in account. A pair without a bell time on its weekday has
 * no end to measure and is never listed. Two statements whatever the size of the journal: the settings (default bell
 * profile) and the columns.
 */
@Service
@Transactional(readOnly = true)
public class PendingPairsService {

    /** How far back {@code since} may reach: the morning summary looks one week back. */
    public static final int MAX_DAYS_BACK = 8;

    /** An id that matches nothing, so a native query never binds a null uuid. */
    private static final UUID NOBODY = new UUID(0, 0);

    private static final String PENDING = """
            SELECT c.id AS column_id, c.gradebook_id AS gradebook_id, g.group_id AS group_id, sg.code AS group_code,
                   g.discipline_id AS discipline_id, d.short_name AS discipline_short, d.name AS discipline_name,
                   c.teacher_id AS teacher_id, t.account_id AS account_id, c.slot_date AS day, c.slot_pair AS pair,
                   c.subgroup_number AS subgroup, c.change_id IS NOT NULL AS from_change,
                   b.starts_at AS starts_at, b.ends_at AS ends_at
            FROM journal_column c
                     JOIN gradebook g ON g.id = c.gradebook_id
                     JOIN semester s ON s.id = g.semester_id
                     JOIN student_group sg ON sg.id = g.group_id
                     JOIN discipline d ON d.id = g.discipline_id
                     JOIN teacher t ON t.id = c.teacher_id
                     JOIN bell_slot b ON b.profile_id = coalesce(s.bell_profile_id, :defaultProfile)
                         AND b.weekday = extract(isodow FROM c.slot_date) AND b.pair_number = c.slot_pair
            WHERE c.kind = 'LESSON' AND c.state = 'ACTIVE' AND c.slot_date BETWEEN :from AND :to
              AND t.account_id IS NOT NULL AND t.active
              AND NOT EXISTS (SELECT 1 FROM journal_entry e WHERE e.column_id = c.id)
            ORDER BY c.slot_date, c.slot_pair, c.teacher_id, sg.code, c.subgroup_number, c.id
            """;

    private final EntityManager entityManager;
    private final SettingsService settings;
    private final Clock clock;

    PendingPairsService(EntityManager entityManager, SettingsService settings, Clock clock) {
        this.entityManager = entityManager;
        this.settings = settings;
        this.clock = clock;
    }

    /**
     * @throws FieldValidationException {@code since} more than {@value #MAX_DAYS_BACK} days back
     */
    public PendingPairsDto pending(Instant since) {
        Objects.requireNonNull(since, "since");
        Instant now = clock.instant();
        if (since.isBefore(now.minus(Duration.ofDays(MAX_DAYS_BACK)))) {
            throw FieldValidationException.of("since", "Не раніше ніж за " + MAX_DAYS_BACK
                    + " днів до цього моменту");
        }
        if (since.isAfter(now)) {
            return new PendingPairsDto(since, now, List.of());
        }
        LocalDate from = since.atZone(TimeConfig.KYIV).toLocalDate();
        LocalDate to = now.atZone(TimeConfig.KYIV).toLocalDate();
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery(PENDING, Tuple.class)
                .setParameter("from", from)
                .setParameter("to", to)
                .setParameter("defaultProfile", settings.activeBellProfileId().orElse(NOBODY))
                .getResultList();
        List<PendingPairDto> pairs = new ArrayList<>();
        for (Tuple row : rows) {
            LocalDate day = Rows.date(row.get("day"));
            LocalTime endsAt = Rows.time(row.get("ends_at"));
            Instant ended = day.atTime(endsAt).atZone(TimeConfig.KYIV).toInstant();
            if (ended.isBefore(since) || ended.isAfter(now)) {
                continue;
            }
            Instant started = day.atTime(Rows.time(row.get("starts_at"))).atZone(TimeConfig.KYIV).toInstant();
            pairs.add(new PendingPairDto(Rows.uuid(row.get("column_id")), Rows.uuid(row.get("gradebook_id")), day,
                    Rows.integer(row.get("pair")), started, ended, Rows.integer(row.get("subgroup")),
                    Rows.bool(row.get("from_change")),
                    new GroupDto(Rows.uuid(row.get("group_id")), Rows.text(row.get("group_code"))),
                    new DisciplineDto(Rows.uuid(row.get("discipline_id")), Rows.text(row.get("discipline_short")),
                            Rows.text(row.get("discipline_name"))),
                    new TeacherDto(Rows.uuid(row.get("teacher_id")), Rows.uuid(row.get("account_id")))));
        }
        return new PendingPairsDto(since, now, pairs);
    }
}
