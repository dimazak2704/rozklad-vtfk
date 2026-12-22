package ua.vtc.rozklad.core.order.internal.publicview;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.OrderKind;
import ua.vtc.rozklad.contracts.OrderRowType;
import ua.vtc.rozklad.contracts.OrderStatus;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.DisciplineRepository;
import ua.vtc.rozklad.core.catalog.Room;
import ua.vtc.rozklad.core.catalog.RoomRepository;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.StudentGroupRepository;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.catalog.TeacherRepository;
import ua.vtc.rozklad.core.order.OrderDocument;
import ua.vtc.rozklad.core.order.OrderDocumentRepository;
import ua.vtc.rozklad.core.order.OrderItem;
import ua.vtc.rozklad.core.order.internal.draft.OrderTexts;
import ua.vtc.rozklad.core.order.internal.support.OrderCalendar;
import ua.vtc.rozklad.core.shared.text.UkrainianText;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.substitution.ChangeRepository;
import ua.vtc.rozklad.core.timetable.LessonRepository;
import ua.vtc.rozklad.core.timetable.LessonStatus;

/**
 * Public changes of a date, taken from the published orders only (the document of record): the
 * main order first, then its amendments, rows grouped by group and ordered by course and code.
 * A room-change row prints only group, pair and room; for the site it also names the scheduled
 * lesson with its subgroup and its old room, taken from the change behind the row. A pair that later
 * decisions changed again is one row with its last state ({@link CorrectedPairs}); the document prints every step.
 */
@Service
@Transactional(readOnly = true)
class PublicChanges {

    private final OrderDocumentRepository orders;
    private final ChangeRepository changes;
    private final StudentGroupRepository groups;
    private final OrderCalendar calendar;
    private final DisciplineRepository disciplines;
    private final TeacherRepository teachers;
    private final RoomRepository rooms;
    private final LessonRepository lessons;

    PublicChanges(OrderDocumentRepository orders, ChangeRepository changes, StudentGroupRepository groups,
                  OrderCalendar calendar, DisciplineRepository disciplines, TeacherRepository teachers,
                  RoomRepository rooms, LessonRepository lessons) {
        this.orders = orders;
        this.changes = changes;
        this.groups = groups;
        this.calendar = calendar;
        this.disciplines = disciplines;
        this.teachers = teachers;
        this.rooms = rooms;
        this.lessons = lessons;
    }

    PublicChangesDto of(LocalDate date) {
        Parity parity = calendar.parityOrNull(date);
        List<OrderDocument> published = orders.findAllByDateAndStatusOrderByCreatedAt(date, OrderStatus.PUBLISHED)
                .stream()
                .sorted(Comparator.comparing((OrderDocument order) -> order.getKind() == OrderKind.AMENDMENT)
                        .thenComparing(OrderDocument::getNumber))
                .toList();
        PublicChangesDto.PublishedOrder main = published.stream()
                .filter(order -> order.getKind() == OrderKind.ORDER)
                .findFirst()
                .map(PublicChanges::summary)
                .orElse(null);
        List<PublicChangesDto.PublishedOrder> amendments = published.stream()
                .filter(order -> order.getKind() == OrderKind.AMENDMENT)
                .map(PublicChanges::summary)
                .toList();
        List<PrintedRow> rows = published.stream()
                .flatMap(order -> order.getItems().stream().map(item -> new PrintedRow(item, order.getNumber())))
                .toList();
        boolean changedAgain = !amendments.isEmpty()
                || published.stream().anyMatch(order -> order.getCorrectedAt() != null);
        return new PublicChangesDto(date, parity, calendar.isStudyDay(date), UkrainianText.weekday(date.getDayOfWeek()),
                main, amendments, grouped(rows, changedAgain ? date : null), orders.findFirstDate(OrderStatus.PUBLISHED),
                orders.findLastDate(OrderStatus.PUBLISHED));
    }

    private static PublicChangesDto.PublishedOrder summary(OrderDocument order) {
        return new PublicChangesDto.PublishedOrder(order.getId(), order.getNumber(), order.getPublishedAt(),
                order.isImported(), order.getCorrectedAt());
    }

    /** {@code correctedDate}: the date when its order was corrected, {@code null} otherwise. */
    private List<PublicChangesDto.GroupChanges> grouped(List<PrintedRow> rows, LocalDate correctedDate) {
        List<OrderItem> items = rows.stream().map(PrintedRow::item).toList();
        Map<UUID, Change> changesById = changes.findAllById(items.stream().map(OrderItem::getChangeId)
                        .filter(Objects::nonNull).distinct().toList()).stream()
                .collect(Collectors.toMap(Change::getId, Function.identity()));
        Map<String, StudentGroup> groupsByCode = groups.findAllById(changesById.values().stream()
                        .map(Change::getGroupId).distinct().toList()).stream()
                .collect(Collectors.toMap(StudentGroup::getCode, Function.identity(), (first, second) -> first));

        RoomChangeLessons roomChanges = roomChangeLessons(rows, changesById);
        Set<UUID> sharedRooms = roomRowsOfSeveralSubgroups(changesById);

        List<CorrectedPairs.Row> shown = new ArrayList<>(rows.size());
        for (PrintedRow row : rows) {
            OrderItem item = row.item();
            Change change = item.getChangeId() == null ? null : changesById.get(item.getChangeId());
            shown.add(new CorrectedPairs.Row(item.getGroupCode(), change, view(item, change, row.orderNumber(),
                    roomChanges, change != null && sharedRooms.contains(change.getId()))));
        }
        if (correctedDate != null && !changesById.isEmpty()) {
            shown = CorrectedPairs.lastState(shown, lessons.findAllByChangeIdIn(changesById.keySet()),
                    lessons.findAllByDateAndStatus(correctedDate, LessonStatus.SCHEDULED),
                    id -> roomName(id, roomChanges));
        }
        Map<String, List<PublicChangesDto.ChangeView>> byGroup = new LinkedHashMap<>();
        shown.forEach(row -> byGroup.computeIfAbsent(row.groupCode(), code -> new ArrayList<>()).add(row.view()));
        Comparator<String> alphabetical = UkrainianText.collator();
        return byGroup.entrySet().stream()
                .map(entry -> new PublicChangesDto.GroupChanges(groupRef(entry.getKey(), groupsByCode),
                        entry.getValue()))
                .sorted(Comparator.comparingInt((PublicChangesDto.GroupChanges group) -> group.group().course())
                        .thenComparing(group -> group.group().code(), alphabetical))
                .toList();
    }

    private PublicChangesDto.ChangeGroup groupRef(String code, Map<String, StudentGroup> known) {
        StudentGroup group = known.get(code);
        if (group == null) {
            group = groups.findByCode(code).orElse(null);
        }
        // рядок історичного розпорядження може посилатися на групу, якої вже немає в каталозі
        return group != null ? new PublicChangesDto.ChangeGroup(group.getId(), group.getCode(), group.getCourse())
                : new PublicChangesDto.ChangeGroup(null, code, Character.isDigit(code.charAt(0)) ? code.charAt(0) - '0' : 0);
    }

    private static PublicChangesDto.ChangeView view(OrderItem item, Change change, Integer orderNumber,
                                                    RoomChangeLessons roomChanges, boolean severalSubgroups) {
        PublicChangesDto.Side from = new PublicChangesDto.Side(item.getFromDiscipline(), item.getFromTeacher());
        String previousRoom = null;
        boolean oneLesson = !severalSubgroups && describesScheduledLesson(item, change);
        if (oneLesson) {
            from = new PublicChangesDto.Side(roomChanges.discipline(change.getOrigDisciplineId()),
                    roomChanges.teacher(change.getOrigTeacherId()));
            previousRoom = roomChanges.room(change.getOrigRoomId());
        }
        return new PublicChangesDto.ChangeView(item.getPairLabel(), item.getRowType(), from, item.getReasonText(),
                new PublicChangesDto.Side(item.getToDiscipline(), item.getToTeacher()), item.getRoomText(),
                subgroupNote(item, change, oneLesson), orderNumber, previousRoom);
    }

    /**
     * Room-change rows (their change ids) that stand for several subgroups going to one room: the order prints the
     * room once, so only the changes of the order show it. A merged row keeps the change of its first subgroup; the
     * others are changes of the same order, slot and room without a row of their own.
     */
    private Set<UUID> roomRowsOfSeveralSubgroups(Map<UUID, Change> changesById) {
        List<Change> ofSubgroup = changesById.values().stream()
                .filter(change -> change.getKind() == ChangeKind.ROOM_CHANGE && change.getSubgroupNumber() != 0)
                .toList();
        List<Change> withoutRow = ofSubgroup.stream().map(Change::getOrderId).filter(Objects::nonNull).distinct()
                .flatMap(orderId -> changes.findAllByOrderId(orderId).stream())
                .filter(change -> change.getKind() == ChangeKind.ROOM_CHANGE && !changesById.containsKey(change.getId()))
                .toList();
        return ofSubgroup.stream()
                .filter(printed -> withoutRow.stream().anyMatch(other -> other.getOrderId().equals(printed.getOrderId())
                        && other.getGroupId().equals(printed.getGroupId())
                        && other.getPairFrom() == printed.getPairFrom() && other.getPairTo() == printed.getPairTo()
                        && other.getSubgroupNumber() != printed.getSubgroupNumber()
                        && Objects.equals(other.getNewRoomId(), printed.getNewRoomId())))
                .map(Change::getId)
                .collect(Collectors.toSet());
    }

    /**
     * A room-change row of one change: rows merged from several subgroups («304/309») and imported
     * paper rows (no change) keep only what the order prints.
     */
    private static boolean describesScheduledLesson(OrderItem item, Change change) {
        return item.getRowType() == OrderRowType.ROOM_CHANGE && change != null
                && (item.getRoomText() == null || !item.getRoomText().contains("/"));
    }

    /** Names of the scheduled lessons behind the room-change rows, read in one query per catalog. */
    private RoomChangeLessons roomChangeLessons(List<PrintedRow> rows, Map<UUID, Change> changesById) {
        List<Change> roomChanges = rows.stream()
                .map(PrintedRow::item)
                .filter(item -> item.getRowType() == OrderRowType.ROOM_CHANGE && item.getChangeId() != null)
                .map(item -> changesById.get(item.getChangeId()))
                .filter(Objects::nonNull)
                .toList();
        if (roomChanges.isEmpty()) {
            return RoomChangeLessons.NONE;
        }
        return new RoomChangeLessons(
                names(disciplines.findAllById(ids(roomChanges.stream().map(Change::getOrigDisciplineId))),
                        Discipline::getId, Discipline::getShortName),
                names(teachers.findAllById(ids(roomChanges.stream().map(Change::getOrigTeacherId))),
                        Teacher::getId, Teacher::getDisplayName),
                names(rooms.findAllById(ids(roomChanges.stream().map(Change::getOrigRoomId))),
                        Room::getId, Room::getName));
    }

    /** Room of the timetable of a lesson that came back into another one: only room-change rows had theirs read. */
    private String roomName(UUID id, RoomChangeLessons known) {
        if (id == null || known.room(id) != null) {
            return known.room(id);
        }
        return rooms.findById(id).map(Room::getName).orElse(null);
    }

    private static List<UUID> ids(Stream<UUID> ids) {
        return ids.filter(Objects::nonNull).distinct().toList();
    }

    private static <T> Map<UUID, String> names(List<T> entities, Function<T, UUID> id, Function<T, String> name) {
        // a teacher may have no display name: keep the null instead of failing the whole page
        Map<UUID, String> byId = new HashMap<>();
        entities.forEach(entity -> byId.put(id.apply(entity), name.apply(entity)));
        return byId;
    }

    /** Short discipline names, teacher display names and room names by id. */
    private record RoomChangeLessons(Map<UUID, String> disciplines, Map<UUID, String> teachers,
                                     Map<UUID, String> rooms) {

        static final RoomChangeLessons NONE = new RoomChangeLessons(Map.of(), Map.of(), Map.of());

        String discipline(UUID id) {
            return id == null ? null : disciplines.get(id);
        }

        String teacher(UUID id) {
            return id == null ? null : teachers.get(id);
        }

        String room(UUID id) {
            return id == null ? null : rooms.get(id);
        }
    }

    /** A row with the number of the order (or amendment) it is printed in. */
    private record PrintedRow(OrderItem item, Integer orderNumber) {
    }

    /**
     * «1 підгрупа» for a row of one subgroup; merged rows of several subgroups need no note. The order marks one
     * subgroup at the teacher; a room-change row prints no teacher, so its subgroup comes from the change
     * ({@code oneRoomChange}: the row is about one lesson).
     */
    private static String subgroupNote(OrderItem item, Change change, boolean oneRoomChange) {
        if (change == null || change.getSubgroupNumber() == 0) {
            return null;
        }
        boolean singleSubgroup = oneRoomChange || endsWithMark(item.getFromTeacher())
                || endsWithMark(item.getToTeacher());
        return singleSubgroup ? change.getSubgroupNumber() + " підгрупа" : null;
    }

    private static boolean endsWithMark(String teacher) {
        return teacher != null && teacher.endsWith(OrderTexts.ONE_SUBGROUP);
    }
}
