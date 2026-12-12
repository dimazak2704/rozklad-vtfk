package ua.vtc.rozklad.core.cabinet.internal.seen;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.DigestEntry;
import ua.vtc.rozklad.core.cabinet.internal.notify.StudentDigestService;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleAssembler;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleService;

/**
 * The «нове» badges of the cabinet's tabs ({@code GET /api/student/me/news}): changed lessons of the coming week, new
 * grades and new absences written since the student last opened each area, never older than
 * {@link #WINDOW}. Grades and absences are counted from the student's own journal view (the digest builder), so a
 * hidden column or a private comment never makes a badge. Statements: the marks (1), the week's schedule, and the
 * digest of the active semester (2 + 4 per gradebook at most).
 */
@Service
@Transactional(readOnly = true)
public class CabinetNewsService {

    static final Duration WINDOW = Duration.ofDays(14);
    static final int SCHEDULE_DAYS = 7;

    private final CabinetSeenStore seen;
    private final StudentScheduleService schedules;
    private final StudentDigestService digests;
    private final Clock clock;

    CabinetNewsService(CabinetSeenStore seen, StudentScheduleService schedules, StudentDigestService digests,
                       Clock clock) {
        this.seen = seen;
        this.schedules = schedules;
        this.digests = digests;
        this.clock = clock;
    }

    public NewsDto news(UUID studentId) {
        Map<SeenArea, CabinetSeenStore.Mark> marks = seen.marks(studentId);
        Instant floor = clock.instant().minus(WINDOW);
        LocalDate today = LocalDate.now(clock);
        int schedule = StudentScheduleAssembler.unseen(schedules.days(studentId, today,
                today.plusDays(SCHEDULE_DAYS - 1L), after(marks.get(SeenArea.SCHEDULE), floor)));
        Instant gradesAfter = after(marks.get(SeenArea.GRADES), floor);
        Instant absencesAfter = after(marks.get(SeenArea.ABSENCES), floor);
        Instant since = gradesAfter.isBefore(absencesAfter) ? gradesAfter : absencesAfter;
        List<DigestEntry> entries = digests.digest(studentId, since, List.of()).gradebooks().stream()
                .flatMap(book -> book.entries().stream()).toList();
        int grades = 0;
        int absences = 0;
        for (DigestEntry entry : entries) {
            boolean absence = entry.mark() != null && entry.mark().absence();
            if (absence && entry.updatedAt().isAfter(absencesAfter)) {
                absences++;
            } else if (!absence && entry.updatedAt().isAfter(gradesAfter)) {
                grades++;
            }
        }
        return new NewsDto(area(marks.get(SeenArea.SCHEDULE), schedule), area(marks.get(SeenArea.GRADES), grades),
                area(marks.get(SeenArea.ABSENCES), absences));
    }

    private static Instant after(CabinetSeenStore.Mark mark, Instant floor) {
        return mark != null && mark.seenAt().isAfter(floor) ? mark.seenAt() : floor;
    }

    private static Area area(CabinetSeenStore.Mark mark, int unseen) {
        return new Area(mark == null ? null : mark.seenAt(), unseen);
    }

    /** Badges by area. */
    public record NewsDto(Area schedule, Area grades, Area absences) {
    }

    /** {@code seenAt} {@code null}: never opened. */
    public record Area(Instant seenAt, int unseen) {
    }
}
