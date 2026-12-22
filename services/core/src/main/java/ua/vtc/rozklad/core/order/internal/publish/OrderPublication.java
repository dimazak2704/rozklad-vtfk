package ua.vtc.rozklad.core.order.internal.publish;

import java.time.Clock;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.OrderKind;
import ua.vtc.rozklad.contracts.events.EventEnvelope;
import ua.vtc.rozklad.contracts.events.OrderPayload;
import ua.vtc.rozklad.contracts.events.OrderPublished;
import ua.vtc.rozklad.contracts.events.ScheduleChangeReason;
import ua.vtc.rozklad.contracts.events.ScheduleChanged;
import ua.vtc.rozklad.core.calendar.Semester;
import ua.vtc.rozklad.core.calendar.SemesterRepository;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.StudentGroupRepository;
import ua.vtc.rozklad.core.catalog.TeacherRepository;
import ua.vtc.rozklad.core.order.OrderDocument;
import ua.vtc.rozklad.core.order.OrderDocumentRepository;
import ua.vtc.rozklad.core.order.OrderRevision;
import ua.vtc.rozklad.core.order.OrderRevisionRepository;
import ua.vtc.rozklad.core.order.internal.draft.ChangeRow;
import ua.vtc.rozklad.core.order.internal.draft.ChangeRows;
import ua.vtc.rozklad.core.order.internal.draft.OrderDrafts;
import ua.vtc.rozklad.core.order.internal.draft.OrderRowComposer;
import ua.vtc.rozklad.core.order.internal.draft.OrderTexts;
import ua.vtc.rozklad.core.order.internal.numbering.OrderNumberingService;
import ua.vtc.rozklad.core.order.internal.view.OrderCorrections;
import ua.vtc.rozklad.core.order.internal.view.OrderDto;
import ua.vtc.rozklad.core.order.internal.view.OrderViews;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.ConflictException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.sse.SseAfterCommit;
import ua.vtc.rozklad.core.shared.sse.SseEventTypes;
import ua.vtc.rozklad.core.shared.text.UkrainianText;
import ua.vtc.rozklad.core.substitution.AppliedChanges;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.substitution.ChangePublication;
import ua.vtc.rozklad.core.substitution.ChangeRepository;

/**
 * Publication of an order (DOMAIN §7–§8) in one transaction: the next number of the semester (not
 * below its first number, {@link OrderNumberingService}) is taken under an advisory lock (no gaps, no duplicates under concurrent publications), the
 * confirmed changes of the draft are applied to the dated lessons (conflicts → 409, nothing is
 * published), and {@code order.published} with the full payload plus {@code schedule.changed}
 * go to the outbox. A draft whose rows no longer match the confirmed changes is stale (409):
 * only what the dispatcher has seen gets published.
 *
 * <p>A correction draft is published into its order ({@link #publishCorrection}): no new number, the confirmed
 * changes are applied with the order's id, the printed version before it is kept in {@code order_revision}, the
 * order takes the new rows and {@code order.published} carries the whole corrected order (same id and number,
 * {@code revision} + 1) with the rows that differ, so only those groups and teachers are told.
 */
@Service
@Transactional
public class OrderPublication {

    static final String NOTHING_TO_CORRECT = "У виправленні нічого не змінено — публікувати нічого.";

    static final String STALE_DRAFT = "Чернетка застаріла: після її формування змінилися підтверджені зміни. "
            + "Оновіть чернетку, перевірте її і опублікуйте ще раз.";

    private final OrderDocumentRepository orders;
    private final OrderRevisionRepository revisions;
    private final OrderDrafts drafts;
    private final SemesterRepository semesters;
    private final ChangeRepository changes;
    private final ChangeRows rows;
    private final ChangePublication changePublication;
    private final OrderNumberingService numbering;
    private final StudentGroupRepository groups;
    private final TeacherRepository teachers;
    private final ApplicationEventPublisher events;
    private final SseAfterCommit sse;
    private final Clock clock;

    public OrderPublication(OrderDocumentRepository orders, OrderRevisionRepository revisions, OrderDrafts drafts,
                            SemesterRepository semesters, ChangeRepository changes,
                            ChangeRows rows, ChangePublication changePublication, OrderNumberingService numbering,
                            StudentGroupRepository groups,
                            TeacherRepository teachers, ApplicationEventPublisher events, SseAfterCommit sse,
                            Clock clock) {
        this.orders = orders;
        this.revisions = revisions;
        this.drafts = drafts;
        this.semesters = semesters;
        this.changes = changes;
        this.rows = rows;
        this.changePublication = changePublication;
        this.numbering = numbering;
        this.groups = groups;
        this.teachers = teachers;
        this.events = events;
        this.sse = sse;
        this.clock = clock;
    }

    public OrderDto publish(UUID orderId, String actor) {
        UUID semesterId = orders.findSemesterIdById(orderId)
                .orElseThrow(() -> NotFoundException.of("Розпорядження", orderId));
        // замок нумерації береться до читання розпорядження: так паралельна публікація бачить свіжий стан
        orders.lockNumbering(semesterId);
        OrderDocument order = orders.findWithItemsById(orderId)
                .orElseThrow(() -> NotFoundException.of("Розпорядження", orderId));
        orders.lockDate(semesterId, order.getDate());
        if (!order.isDraft()) {
            throw new BusinessRuleException("ORDER_ALREADY_PUBLISHED", "Розпорядження вже опубліковане.");
        }
        // рішення цієї дати (скасування, відповіді викладачів) чекають на публікацію, а не перехрещують
        // з нею замки рядків занять і змін
        changes.lockDecisionsOf(order.getDate());
        List<Change> confirmed = changes.findAllByDateAndStatusIn(order.getDate(), Set.of(ChangeStatus.CONFIRMED));
        if (order.getKind() == OrderKind.CORRECTION) {
            return publishCorrection(order, confirmed, semesterId, actor);
        }
        OrderRowComposer.Rows composed = OrderRowComposer.compose(rows.of(confirmed));
        if (!OrderDrafts.sameRows(order, composed)) {
            throw new ConflictException(STALE_DRAFT);
        }
        if (order.getKind() == OrderKind.AMENDMENT && confirmed.isEmpty()) {
            throw new BusinessRuleException("AMENDMENT_EMPTY", "У доповненні немає нових змін — публікувати нічого.");
        }
        AppliedChanges applied = confirmed.isEmpty()
                ? new AppliedChanges(List.of(), Set.of(), Set.of(), Set.of())
                : changePublication.apply(confirmed.stream().map(Change::getId).toList(), order.getId(), actor);

        int number = numbering.nextNumber(semesterId);
        if (order.getKind() == OrderKind.ORDER) {
            order.setTitle(OrderTexts.mainTitle(number));
        }
        order.markPublished(number, clock.instant(), actor);
        orders.flush();

        OrderPayload payload = OrderViews.toPayload(order, semesterName(semesterId), affectedGroups(applied.groupIds()),
                affectedTeachers(applied.teacherIds()), composed.lessonTeachers());
        return announce(order, payload, applied);
    }

    /**
     * Publishes the correction draft {@code draft} into its order. The draft must still match the changes the order
     * applied plus the confirmed ones (else 409, like a stale draft) and differ from the published version
     * (else 422 {@code CORRECTION_EMPTY}). Told are the groups and teachers of the newly applied changes and of the
     * changes behind every row that was added, changed or removed.
     */
    private OrderDto publishCorrection(OrderDocument draft, List<Change> confirmed, UUID semesterId, String actor) {
        OrderDocument order = orders.findWithItemsById(draft.getParentId())
                .orElseThrow(() -> NotFoundException.of("Розпорядження", draft.getParentId()));
        List<Change> behind = drafts.correctionChanges(order, confirmed);
        List<ChangeRow> behindRows = rows.of(behind);
        OrderRowComposer.Rows composed = OrderRowComposer.compose(behindRows);
        if (!OrderDrafts.sameRows(draft, composed)) {
            throw new ConflictException(STALE_DRAFT);
        }
        OrderCorrections.Difference difference = OrderCorrections.between(order, draft);
        if (confirmed.isEmpty() && difference.isEmpty() && order.getNotes().equals(draft.getNotes())) {
            throw new BusinessRuleException("CORRECTION_EMPTY", NOTHING_TO_CORRECT);
        }
        AppliedChanges applied = confirmed.isEmpty()
                ? new AppliedChanges(List.of(), Set.of(), Set.of(), Set.of())
                : changePublication.apply(confirmed.stream().map(Change::getId).toList(), order.getId(), actor);

        revisions.save(OrderRevision.of(order, clock.instant(), actor));
        order.applyCorrection(draft, clock.instant(), actor);
        orders.delete(draft);
        orders.flush();

        Set<UUID> groupIds = new HashSet<>(applied.groupIds());
        Set<UUID> teacherIds = new HashSet<>(applied.teacherIds());
        Set<UUID> differing = difference.changeIds();
        behind.stream().filter(change -> differing.contains(change.getId())).forEach(change -> {
            groupIds.add(change.getGroupId());
            teacherIds.addAll(teachersOf(change));
        });
        OrderPayload payload = OrderViews.toCorrectedPayload(order, semesterName(semesterId),
                affectedGroups(groupIds), affectedTeachers(teacherIds), difference, composed.lessonTeachers(),
                lessonTeachersBefore(behindRows, confirmed));
        return announce(order, payload, applied);
    }

    /**
     * Teachers of the room-change rows of the version a correction replaces, from the changes it had applied. A row
     * stored without its change (none of ours is) has no entry: its teacher is not found by name, as before.
     */
    private static Map<UUID, String> lessonTeachersBefore(List<ChangeRow> behind, List<Change> confirmed) {
        Set<UUID> added = confirmed.stream().map(Change::getId).collect(Collectors.toSet());
        return OrderRowComposer.compose(behind.stream().filter(row -> !added.contains(row.changeId())).toList())
                .lessonTeachers();
    }

    /** Teachers whose lesson a change touches: the scheduled one and the assigned ones. */
    private static Set<UUID> teachersOf(Change change) {
        Set<UUID> teachers = new HashSet<>(change.assignedTeacherIds());
        if (change.getOrigTeacherId() != null) {
            teachers.add(change.getOrigTeacherId());
        }
        return teachers;
    }

    private String semesterName(UUID semesterId) {
        Semester semester = semesters.findById(semesterId).orElseThrow(() -> NotFoundException.of("Семестр", semesterId));
        return semester.getName();
    }

    /** {@code order.published} and {@code schedule.changed} to the outbox, the SSE events after commit. */
    private OrderDto announce(OrderDocument order, OrderPayload payload, AppliedChanges applied) {
        events.publishEvent(new OrderPublished(EventEnvelope.create(clock), payload));
        OrderDto dto = OrderViews.toDto(order);
        sse.broadcast(SseEventTypes.ORDER_PUBLISHED, new OrderDto.Summary(order.getId(), order.getNumber(),
                order.getDate(), order.getKind(), order.getStatus(), order.getItems().size(), order.getPublishedAt(),
                false, order.getCorrectedAt()));
        if (!applied.changeIds().isEmpty()) {
            ScheduleChanged scheduleChanged = new ScheduleChanged(EventEnvelope.create(clock),
                    applied.dates().stream().sorted().toList(), List.copyOf(applied.groupIds()),
                    List.copyOf(applied.teacherIds()), ScheduleChangeReason.ORDER_PUBLISHED);
            events.publishEvent(scheduleChanged);
            sse.broadcast(SseEventTypes.SCHEDULE_CHANGED, scheduleChanged);
        }
        return dto;
    }

    private List<OrderPayload.AffectedGroup> affectedGroups(Set<UUID> groupIds) {
        Comparator<String> alphabetical = UkrainianText.collator();
        return groups.findAllById(groupIds).stream()
                .sorted(Comparator.comparingInt(StudentGroup::getCourse)
                        .thenComparing(StudentGroup::getCode, alphabetical))
                .map(group -> new OrderPayload.AffectedGroup(group.getId(), group.getCode()))
                .toList();
    }

    private List<OrderPayload.AffectedTeacher> affectedTeachers(Set<UUID> teacherIds) {
        Comparator<String> alphabetical = UkrainianText.collator();
        return teachers.findAllById(teacherIds).stream()
                .map(teacher -> new OrderPayload.AffectedTeacher(teacher.getId(), teacher.getShortName()))
                .sorted(Comparator.comparing(OrderPayload.AffectedTeacher::name, alphabetical))
                .toList();
    }
}
