package ua.vtc.rozklad.core.curator.internal;

import java.time.Clock;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.GroupMember;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.curator.CuratorExcuse;
import ua.vtc.rozklad.core.curator.CuratorExcuseRepository;
import ua.vtc.rozklad.core.curator.ExcuseRange;
import ua.vtc.rozklad.core.curator.internal.CuratorAccess.GroupAccess;
import ua.vtc.rozklad.core.curator.internal.CuratorAccess.GroupContext;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.ExcuseCreate;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.ExcuseDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.ExcuseUpdate;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.ExcusesDto;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.StudentAbsence;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * Excuses (довідки, C-03, DEC-14) of a curated group: the curator of the group and the admin list, enter, change and
 * delete them. Changes carry {@code If-Match} with the excuse's version (ROADMAP §4.3 rule 2): missing → 428, stale →
 * 409. An excuse may only cover days the student was in the group and never shares a day with another excuse of the
 * student (checked under the student's row lock). The note is personal and never logged.
 */
@Service
public class ExcuseService {

    private static final Logger log = LoggerFactory.getLogger(ExcuseService.class);

    private final CuratorAccess access;
    private final CuratorExcuseRepository excuses;
    private final ContingentQueries contingent;
    private final JournalQueries journal;
    private final Clock clock;

    ExcuseService(CuratorAccess access, CuratorExcuseRepository excuses, ContingentQueries contingent,
                  JournalQueries journal, Clock clock) {
        this.access = access;
        this.excuses = excuses;
        this.contingent = contingent;
        this.journal = journal;
        this.clock = clock;
    }

    /** Excuses of the group's students sharing a day with the semester, the latest first. */
    @Transactional(readOnly = true)
    public ExcusesDto list(UUID groupId, UUID semesterId, CurrentUser user) {
        GroupContext context = access.groupContext(groupId, semesterId, user);
        LocalDate from = context.semester().startsOn();
        LocalDate to = context.semester().endsOn();
        Map<UUID, StudentRef> roster = new LinkedHashMap<>();
        contingent.members(groupId, from, to).forEach(m -> roster.putIfAbsent(m.student().id(), m.student()));
        if (roster.isEmpty()) {
            return new ExcusesDto(CuratorReadService.group(context.group()),
                    CuratorReadService.semester(context.semester()), List.of());
        }
        List<CuratorExcuse> rows = excuses.findOverlapping(roster.keySet(), from, to);
        LocalDate asOf = CuratorReadService.asOf(context.semester(), LocalDate.now(clock));
        Map<UUID, Integer> covered = rows.isEmpty() ? Map.of() : CuratorReadService.coveredHours(
                AttendanceTally.classify(journal.absenceHours(groupId, from, asOf),
                        rows.stream().map(CuratorExcuse::range).toList()));
        List<ExcuseDto> items = rows.stream()
                .sorted(Comparator.comparing(CuratorExcuse::getDateFrom).reversed()
                        .thenComparing(e -> roster.get(e.getStudentId()), StudentRef.ROSTER_ORDER))
                .map(e -> ExcuseMapper.dto(e, roster.get(e.getStudentId()), groupId,
                        covered.getOrDefault(e.getId(), 0), user.isAdmin()))
                .toList();
        return new ExcusesDto(CuratorReadService.group(context.group()),
                CuratorReadService.semester(context.semester()), items);
    }

    /**
     * @throws FieldValidationException dates upside down or longer than a year
     * @throws ua.vtc.rozklad.core.shared.error.BusinessRuleException the student was not in the group then, or
     *                                                                another excuse shares a day
     */
    @Transactional
    public Saved create(UUID groupId, ExcuseCreate request, CurrentUser user) {
        GroupAccess group = access.group(groupId, user);
        validateDates(request.from(), request.to());
        StudentRef student = member(groupId, request.studentId(), request.from(), request.to());
        excuses.lockStudent(student.id());
        requireNoOverlap(student.id(), request.from(), request.to(), null);
        CuratorExcuse excuse = excuses.saveAndFlush(new CuratorExcuse(student.id(), group.id(), request.from(),
                request.to(), request.reason(), note(request.note()), user.username()));
        log.info("Excuse {} for student {} in group {} entered by {}", excuse.getId(), student.id(), groupId,
                user.username());
        return saved(excuse, student, groupId);
    }

    /** @throws org.springframework.web.ErrorResponseException 428 without {@code If-Match}, 409 when stale */
    @Transactional
    public Saved update(UUID groupId, UUID excuseId, String ifMatch, ExcuseUpdate request, CurrentUser user) {
        access.group(groupId, user);
        long version = version(ifMatch);
        CuratorExcuse excuse = ownExcuse(groupId, excuseId);
        validateDates(request.from(), request.to());
        excuses.lockStudent(excuse.getStudentId());
        if (excuse.getVersion() != version) {
            throw CuratorProblems.excuseChanged();
        }
        StudentRef student = member(groupId, excuse.getStudentId(), request.from(), request.to());
        requireNoOverlap(excuse.getStudentId(), request.from(), request.to(), excuse.getId());
        excuse.change(request.from(), request.to(), request.reason(), note(request.note()), user.username());
        excuses.saveAndFlush(excuse);
        log.info("Excuse {} of student {} changed by {}", excuse.getId(), excuse.getStudentId(), user.username());
        return saved(excuse, student, groupId);
    }

    @Transactional
    public void delete(UUID groupId, UUID excuseId, String ifMatch, CurrentUser user) {
        access.group(groupId, user);
        long version = version(ifMatch);
        CuratorExcuse excuse = ownExcuse(groupId, excuseId);
        if (excuse.getVersion() != version) {
            throw CuratorProblems.excuseChanged();
        }
        excuses.delete(excuse);
        excuses.flush();
        log.info("Excuse {} of student {} deleted by {}", excuse.getId(), excuse.getStudentId(), user.username());
    }

    // ------------------------------------------------------------------ rules

    /** An excuse entered in this group; one of another group (or unknown) is 404. */
    private CuratorExcuse ownExcuse(UUID groupId, UUID excuseId) {
        return excuses.findById(excuseId).filter(e -> e.getGroupId().equals(groupId))
                .orElseThrow(CuratorProblems::excuseNotFound);
    }

    static void validateDates(LocalDate from, LocalDate to) {
        if (to.isBefore(from)) {
            throw FieldValidationException.of("to", "Остання дата не може бути раніше першої.");
        }
        if (ChronoUnit.DAYS.between(from, to) > CuratorExcuse.MAX_DAYS) {
            throw FieldValidationException.of("to", "Довідка — не довше року: довша відсутність оформлюється "
                    + "академвідпусткою.");
        }
    }

    /** The student as they were in the group on a day of the range. */
    private StudentRef member(UUID groupId, UUID studentId, LocalDate from, LocalDate to) {
        return contingent.members(groupId, from, to).stream().map(GroupMember::student)
                .filter(student -> student.id().equals(studentId))
                .findFirst().orElseThrow(CuratorProblems::studentNotInGroup);
    }

    private void requireNoOverlap(UUID studentId, LocalDate from, LocalDate to, UUID self) {
        excuses.findOverlapping(List.of(studentId), from, to).stream()
                .filter(other -> !other.getId().equals(self))
                .findFirst()
                .ifPresent(other -> {
                    throw CuratorProblems.overlap(Map.of("id", other.getId(), "from", other.getDateFrom().toString(),
                            "to", other.getDateTo().toString(), "groupId", other.getGroupId()));
                });
    }

    /** {@code If-Match}: {@code "3"}, {@code W/"3"} or {@code 3}. */
    static long version(String ifMatch) {
        if (ifMatch == null || ifMatch.isBlank()) {
            throw CuratorProblems.ifMatchRequired();
        }
        String tag = ifMatch.strip();
        if (tag.startsWith("W/")) {
            tag = tag.substring(2);
        }
        if (tag.length() >= 2 && tag.startsWith("\"") && tag.endsWith("\"")) {
            tag = tag.substring(1, tag.length() - 1);
        }
        try {
            return Long.parseLong(tag);
        } catch (NumberFormatException notAVersion) {
            throw FieldValidationException.of("If-Match", "Заголовок If-Match має містити версію довідки.");
        }
    }

    private static String note(String note) {
        if (note == null || note.isBlank()) {
            return null;
        }
        return note.strip();
    }

    private Saved saved(CuratorExcuse excuse, StudentRef student, UUID groupId) {
        // години, які довідка робить поважними: пропуски студента в групі на ці дати без позначки «поважна»
        LocalDate today = LocalDate.now(clock);
        int covered = 0;
        if (!excuse.getDateFrom().isAfter(today)) {
            LocalDate until = excuse.getDateTo().isAfter(today) ? today : excuse.getDateTo();
            List<StudentAbsence> absences = journal.absenceHours(groupId, excuse.getDateFrom(), until).stream()
                    .filter(a -> a.studentId().equals(student.id())).toList();
            List<ExcuseRange> own = List.of(excuse.range());
            covered = CuratorReadService.coveredHours(AttendanceTally.classify(absences, own))
                    .getOrDefault(excuse.getId(), 0);
        }
        return new Saved(ExcuseMapper.etag(excuse), ExcuseMapper.dto(excuse, student, groupId, covered, true));
    }

    /** A written excuse with its ETag. */
    public record Saved(String etag, ExcuseDto body) {
    }
}
