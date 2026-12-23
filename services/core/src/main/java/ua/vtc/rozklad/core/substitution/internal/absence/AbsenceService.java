package ua.vtc.rozklad.core.substitution.internal.absence;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDate;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.contracts.AbsenceSource;
import ua.vtc.rozklad.contracts.events.AbsenceCancelled;
import ua.vtc.rozklad.contracts.events.AbsenceReported;
import ua.vtc.rozklad.contracts.events.EventEnvelope;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.error.ConflictException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.security.Roles;
import ua.vtc.rozklad.core.shared.sse.SseAfterCommit;
import ua.vtc.rozklad.core.shared.sse.SseEventTypes;
import ua.vtc.rozklad.core.substitution.Absence;
import ua.vtc.rozklad.core.substitution.AbsenceRepository;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.substitution.ChangeRepository;
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceRequests.AbsenceData;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeCommands;
import ua.vtc.rozklad.core.substitution.internal.support.CatalogLookup;
import ua.vtc.rozklad.core.substitution.internal.support.SubstitutionCalendar;

/**
 * Teacher absences (DOMAIN §7) reported by the dispatcher, by the teacher in the cabinet or via the
 * Telegram bot. A new absence publishes {@code absence.reported} (without the private reason) and
 * notifies dispatchers; cancelling or shrinking an absence cancels the changes made for the lessons
 * it no longer covers, and a cancelled absence publishes {@code absence.cancelled}. Overlapping absences
 * of one teacher are rejected; writes of one teacher are serialized by {@link AbsenceRepository#lockTeacher},
 * so parallel requests cannot both pass the check. An edit or a cancellation reads the absence with
 * {@link AbsenceRepository#lockById}: a decision made for it at the same moment is either seen and cancelled here, or
 * waits and is refused.
 * <p>
 * The teacher's own reports (cabinet, bot) start today at the earliest and at most {@value #MAX_DAYS_AHEAD} days
 * ahead (the bot's calendar offers the same), and one teacher reports at most {@value #MAX_SELF_REPORTS_PER_DAY}
 * absences in 24 hours, cancelled ones included: every report is a Telegram message to every admin chat, so a
 * hijacked teacher account cannot flood them or fill the list. A teacher marked inactive (left the college) reports
 * nothing himself until he is active again, whatever is left of his account or bot link. The dispatcher is not limited.
 */
@Service
@Transactional
public class AbsenceService {

    /** SSE event after an absence was edited or cancelled (additive to CONTRACTS, data: {@link AbsenceDto.Summary}). */
    public static final String ABSENCE_UPDATED = "absence.updated";
    /** How far ahead a teacher reports an absence himself; later dates go through the dispatcher. */
    public static final int MAX_DAYS_AHEAD = 90;
    /** Own reports of one teacher in {@link #SELF_REPORT_WINDOW}, cancelled ones included. */
    public static final int MAX_SELF_REPORTS_PER_DAY = 10;
    private static final Duration SELF_REPORT_WINDOW = Duration.ofHours(24);

    private final AbsenceRepository absences;
    private final CatalogLookup catalog;
    private final ChangeRepository changes;
    private final ChangeCommands changeCommands;
    private final AffectedLessons affectedLessons;
    private final ApplicationEventPublisher events;
    private final SseAfterCommit sse;
    private final Clock clock;

    public AbsenceService(AbsenceRepository absences, CatalogLookup catalog, ChangeRepository changes,
                          ChangeCommands changeCommands, AffectedLessons affectedLessons,
                          ApplicationEventPublisher events, SseAfterCommit sse, Clock clock) {
        this.absences = absences;
        this.catalog = catalog;
        this.changes = changes;
        this.changeCommands = changeCommands;
        this.affectedLessons = affectedLessons;
        this.events = events;
        this.sse = sse;
        this.clock = clock;
    }

    /** Active absences overlapping {@code [from, to]}, optionally of one teacher. */
    @Transactional(readOnly = true)
    public List<AbsenceDto> list(LocalDate from, LocalDate to, UUID teacherId) {
        if (to.isBefore(from)) {
            throw new BusinessRuleException("INVALID_PERIOD", "Кінець періоду не може бути раніше за початок.");
        }
        return toDtos(absences.findActiveOverlapping(from, to, teacherId));
    }

    /** All absences of a teacher (including cancelled), newest first. */
    @Transactional(readOnly = true)
    public List<AbsenceDto> ofTeacher(UUID teacherId) {
        return toDtos(absences.findAllByTeacherIdOrderByDateFromDesc(teacherId));
    }

    @Transactional(readOnly = true)
    public AbsenceDto get(UUID id) {
        return toDtos(List.of(find(id))).getFirst();
    }

    public AbsenceDto report(UUID teacherId, AbsenceData data, AbsenceSource source, String actor) {
        return report(teacherId, data, source, actor, null);
    }

    /**
     * {@code actorAccountId}: the account of the dispatcher who registered it (ADMIN). The event names it only
     * when that dispatcher is the absent teacher himself; for WEB and BOT it is the teacher's own account.
     */
    public AbsenceDto report(UUID teacherId, AbsenceData data, AbsenceSource source, String actor,
                             UUID actorAccountId) {
        Teacher teacher = catalog.teacher(teacherId, "teacherId");
        // неактивний викладач (звільнився) сам більше не повідомляє: кабінет і бот можуть ще жити до відкликання
        // доступу й нічного відв'язування чату, а кожне повідомлення йде в усі чати адміністраторів
        if (source != AbsenceSource.ADMIN && !teacher.isActive()) {
            throw new BusinessRuleException("TEACHER_INACTIVE", "Ваш профіль викладача неактивний, тож повідомити "
                    + "про відсутність самому не можна. Зверніться до диспетчера.");
        }
        LocalDate today = LocalDate.now(clock);
        // викладач (кабінет, бот) повідомляє лише про сьогодні й майбутнє: минуле — справа диспетчера,
        // інакше відсутність лягла б на вже опубліковані розпорядження і її не можна було б скасувати
        if (source != AbsenceSource.ADMIN && data.dateTo().isBefore(today)) {
            throw new BusinessRuleException("ABSENCE_IN_PAST", "Не можна повідомити про відсутність, яка вже минула.");
        }
        if (source != AbsenceSource.ADMIN && data.dateFrom().isBefore(today)) {
            throw new BusinessRuleException("ABSENCE_IN_PAST", ("Відсутність можна повідомити лише з сьогодні (%s). "
                    + "Про минулі дні повідомте диспетчера.").formatted(today.format(SubstitutionCalendar.DATE)));
        }
        LocalDate latest = today.plusDays(MAX_DAYS_AHEAD);
        if (source != AbsenceSource.ADMIN && data.dateFrom().isAfter(latest)) {
            throw new BusinessRuleException("ABSENCE_TOO_FAR", ("Відсутність можна повідомити щонайбільше на %d днів "
                    + "наперед (до %s). Про пізніші дати повідомте диспетчера.")
                    .formatted(MAX_DAYS_AHEAD, latest.format(SubstitutionCalendar.DATE)));
        }
        Absence absence = new Absence(teacher.getId(), data.dateFrom(), data.dateTo(), data.reasonCategory(), source,
                actor);
        absence.setPairs(data.pairs());
        absence.setComment(data.cleanComment());
        absences.lockTeacher(teacher.getId());
        if (source != AbsenceSource.ADMIN) {
            requireSelfReportQuota(teacher.getId());
        }
        requireNoOverlap(absence);
        absences.save(absence);
        events.publishEvent(new AbsenceReported(EventEnvelope.create(clock), absence.getId(), teacher.getId(),
                teacher.getShortName(), absence.getDateFrom(), absence.getDateTo(),
                absence.isWholeDay() ? null : absence.getPairs(), source,
                actorAccount(source, actorAccountId, teacher), affectedLessons.count(absence)));
        absences.flush();
        AbsenceDto dto = toDto(absence, teacher, false);
        sse.sendToAnyRole(Roles.OFFICE, SseEventTypes.ABSENCE_CREATED, AbsenceDto.Summary.of(dto));
        return dto;
    }

    /** {@code version} is required: without it a stale form would silently overwrite a newer edit. */
    public AbsenceDto update(UUID id, UUID teacherId, AbsenceData data, Long version, String actor) {
        if (version == null) {
            throw FieldValidationException.of("version", "Вкажіть версію відсутності (поле version з відповіді).");
        }
        // порядок замків: викладач, рядок відсутності, потім дати її змін
        absences.lockTeacher(teacherId);
        Absence absence = lock(id);
        if (version != absence.getVersion()) {
            throw new ObjectOptimisticLockingFailureException(Absence.class, id);
        }
        if (!absence.getTeacherId().equals(teacherId)) {
            throw new BusinessRuleException("ABSENCE_TEACHER_FIXED",
                    "Викладача відсутності змінити не можна: скасуйте її та створіть нову.");
        }
        if (!absence.isActive()) {
            throw new BusinessRuleException("ABSENCE_CANCELLED", "Скасовану відсутність змінити не можна.");
        }
        absence.setDates(data.dateFrom(), data.dateTo());
        absence.setPairs(data.pairs());
        absence.setReasonCategory(data.reasonCategory());
        absence.setComment(data.cleanComment());
        requireNoOverlap(absence);
        changeCommands.cancelForAbsence(absence.getId(), change -> !stillCovered(absence, change), actor,
                "Пара більше не входить у відсутність");
        return announceUpdate(absence);
    }

    /** DELETE by the dispatcher: the absence and its not yet applied changes are cancelled. */
    public void cancel(UUID id, String actor) {
        cancel(id, actor, null);
    }

    /** DELETE by the dispatcher whose account is {@code actorAccountId}. */
    public void cancel(UUID id, String actor, UUID actorAccountId) {
        cancel(lock(id), actor, AbsenceSource.ADMIN, actorAccountId);
    }

    /** DELETE by the teacher: only own absences that have not started yet. */
    public void cancelOwn(UUID id, UUID teacherId, String actor) {
        Absence absence = lock(id);
        if (!absence.getTeacherId().equals(teacherId)) {
            throw new AccessDeniedException("Це відсутність іншого викладача");
        }
        if (!absence.getDateFrom().isAfter(LocalDate.now(clock))) {
            throw new BusinessRuleException("ABSENCE_STARTED",
                    "Скасувати можна лише майбутню відсутність. Якщо плани змінилися, повідомте диспетчера.");
        }
        cancel(absence, actor, AbsenceSource.WEB, null);
    }

    /**
     * Only a real active → cancelled transition publishes {@code absence.cancelled}; cancelling an already
     * cancelled absence again changes nothing and stays silent.
     */
    private void cancel(Absence absence, String actor, AbsenceSource cancelledBy, UUID actorAccountId) {
        if (!absence.isActive()) {
            return;
        }
        absence.cancel();
        changeCommands.cancelForAbsence(absence.getId(), change -> true, actor, "Відсутність скасовано");
        Teacher teacher = catalog.teacher(absence.getTeacherId());
        events.publishEvent(new AbsenceCancelled(EventEnvelope.create(clock), absence.getId(), teacher.getId(),
                teacher.getShortName(), absence.getDateFrom(), absence.getDateTo(),
                absence.isWholeDay() ? null : absence.getPairs(), cancelledBy,
                actorAccount(cancelledBy, actorAccountId, teacher)));
        announceUpdate(absence);
    }

    /**
     * The teacher's own account when he acted on his own absence (cabinet, bot, or the admin panel if he is also a
     * dispatcher); {@code null} otherwise. The dispatchers' letter skips only this account, so a dispatcher still
     * gets the letter about other teachers' absences he entered himself.
     */
    private static UUID actorAccount(AbsenceSource source, UUID dispatcherAccountId, Teacher teacher) {
        if (source != AbsenceSource.ADMIN) return teacher.getAccountId();
        UUID own = teacher.getAccountId();
        return own != null && own.equals(dispatcherAccountId) ? own : null;
    }

    private AbsenceDto announceUpdate(Absence absence) {
        absences.flush();
        AbsenceDto dto = toDtos(List.of(absence)).getFirst();
        sse.sendToAnyRole(Roles.OFFICE, ABSENCE_UPDATED, AbsenceDto.Summary.of(dto));
        return dto;
    }

    private Absence find(UUID id) {
        return absences.findById(id).orElseThrow(() -> NotFoundException.of("Відсутність", id));
    }

    private Absence lock(UUID id) {
        return absences.lockById(id).orElseThrow(() -> NotFoundException.of("Відсутність", id));
    }

    /** Counted under the teacher's lock, so parallel reports cannot all pass. */
    private void requireSelfReportQuota(UUID teacherId) {
        long recent = absences.countByTeacherIdAndSourceNotAndCreatedAtAfter(teacherId, AbsenceSource.ADMIN,
                clock.instant().minus(SELF_REPORT_WINDOW));
        if (recent >= MAX_SELF_REPORTS_PER_DAY) {
            throw new BusinessRuleException("ABSENCE_LIMIT", ("За добу можна повідомити щонайбільше про %d "
                    + "відсутностей. Решту передайте через диспетчера.").formatted(MAX_SELF_REPORTS_PER_DAY));
        }
    }

    /** One teacher cannot be absent twice at the same pair. */
    private void requireNoOverlap(Absence candidate) {
        absences.findActiveOverlapping(candidate.getDateFrom(), candidate.getDateTo(), candidate.getTeacherId())
                .stream()
                .filter(other -> !other.getId().equals(candidate.getId()))
                .filter(other -> other.isWholeDay() || candidate.isWholeDay()
                        || !Collections.disjoint(other.getPairs(), candidate.getPairs()))
                .findFirst()
                .ifPresent(other -> {
                    throw new ConflictException("Відсутність перетинається з уже зареєстрованою (%s–%s)."
                            .formatted(other.getDateFrom().format(SubstitutionCalendar.DATE),
                                    other.getDateTo().format(SubstitutionCalendar.DATE)));
                });
    }

    /** A change for a lesson is still needed while the absence covers that lesson's pair. */
    private static boolean stillCovered(Absence absence, Change change) {
        return change.getOriginalLessonId() == null || absence.covers(change.getDate(), change.getPairFrom());
    }

    private List<AbsenceDto> toDtos(List<Absence> found) {
        Map<UUID, Teacher> teachers = catalog.teachers(found.stream().map(Absence::getTeacherId).toList());
        Set<UUID> published = found.isEmpty() ? Set.of()
                : changes.findAbsenceIdsWithApplied(found.stream().map(Absence::getId).toList());
        return found.stream().map(absence -> toDto(absence, teachers.get(absence.getTeacherId()),
                published.contains(absence.getId()))).toList();
    }

    private static AbsenceDto toDto(Absence absence, Teacher teacher, boolean hasPublishedChanges) {
        return new AbsenceDto(absence.getId(), CatalogLookup.ref(teacher), absence.getDateFrom(), absence.getDateTo(),
                absence.isWholeDay() ? null : absence.getPairs(), absence.getReasonCategory(), absence.getComment(),
                absence.getSource(), absence.getStatus(), absence.getCreatedBy(), absence.getCreatedAt(),
                absence.getVersion(), hasPublishedChanges);
    }
}
