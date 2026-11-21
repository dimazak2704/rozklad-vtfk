package ua.vtc.rozklad.core.journal.internal;

import static ua.vtc.rozklad.core.journal.internal.NativeValues.bool;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.instant;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.integers;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.number;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.text;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.uuid;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.uuids;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import jakarta.persistence.Tuple;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.core.accounting.AccountingQueries;
import ua.vtc.rozklad.core.calendar.BellTimes;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.GroupMember;
import ua.vtc.rozklad.core.contingent.StudentStatus;
import ua.vtc.rozklad.core.contingent.SubgroupSpan;
import ua.vtc.rozklad.core.identity.CurrentUserService;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumnRepository;
import ua.vtc.rozklad.core.journal.JournalEntryRepository;
import ua.vtc.rozklad.core.journal.JournalStudentLabelRepository;
import ua.vtc.rozklad.core.journal.LessonLog;
import ua.vtc.rozklad.core.journal.internal.GradebookAccess.EffectiveScale;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.LabelDto;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.MarkDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookColumnDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookEntryDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookStudentDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookSummaryDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.LessonLogDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.LessonSnapshotDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.MembershipPeriodDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.SlotDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.StudentLabelDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.StudentNameDto;
import ua.vtc.rozklad.core.journal.internal.JournalTime.Now;

/**
 * Reads gradebooks: the caller's list and one gradebook whole (design §5, §11.2, §11.4). A read costs a fixed number
 * of statements whatever the size: the header with the access (one native query), the bell times, the columns with
 * their changes, the cells, the members with their names, their statuses, the subgroups (split disciplines only),
 * the marks, the labels, the student labels and the teachers' names.
 */
@Service
@Transactional(readOnly = true)
public class GradebookReadService {

    /**
     * The gradebook list in one statement whatever the semester's size (1f-1 speed): the candidates first
     * ({@code %s}, a set of gradebook ids), then their columns and load aggregated once each, set-based. The former
     * per-gradebook correlated subqueries over every gradebook of the semester had a planner cost high enough to
     * switch PostgreSQL's JIT on, which alone took ~0.4 s on the stand.
     */
    private static final String LIST = """
            WITH cand AS (%s),
            col AS (
                SELECT c.gradebook_id AS id,
                       count(*) FILTER (WHERE c.state <> 'HIDDEN') AS columns,
                       count(*) FILTER (WHERE c.state <> 'HIDDEN' AND c.kind = 'LESSON' AND c.change_id IS NOT NULL
                                        AND c.teacher_id = :teacherId AND c.slot_date >= :substituteSince)
                           AS own_columns,
                       count(*) FILTER (WHERE c.state = 'ORPHANED') AS orphaned,
                       bool_or(c.kind = 'LESSON' AND c.change_id IS NOT NULL AND c.teacher_id = :teacherId
                               AND c.slot_date >= :substituteSince) AS substitute,
                       string_agg(DISTINCT c.subgroup_number::text, ',') FILTER (WHERE c.subgroup_number > 0)
                           AS column_subgroups,
                       string_agg(DISTINCT c.teacher_id::text, ',') FILTER (WHERE c.kind = 'LESSON'
                           AND c.state = 'ACTIVE' AND c.change_id IS NULL AND c.teacher_id IS NOT NULL) AS scheduled
                FROM journal_column c
                WHERE c.gradebook_id IN (SELECT id FROM cand)
                GROUP BY c.gradebook_id),
            ld AS (
                SELECT g.id AS id, string_agg(DISTINCT lt.teacher_id::text, ',') AS loaded,
                       bool_or(li.split_subgroups) AS split
                FROM gradebook g
                         JOIN load_item li ON li.semester_id = g.semester_id AND li.group_id = g.group_id
                             AND li.discipline_id = g.discipline_id
                         LEFT JOIN load_item_teacher lt ON lt.load_item_id = li.id
                WHERE g.id IN (SELECT id FROM cand)
                GROUP BY g.id)
            SELECT g.id AS id, g.group_id AS group_id, sg.code AS group_code, sg.course AS group_course,
                   sg.curator_teacher_id AS curator_id, d.id AS discipline_id, d.short_name AS discipline_short,
                   d.name AS discipline_name, d.color AS discipline_color, g.revision AS revision,
                   ld.loaded AS loaded, col.scheduled AS scheduled, coalesce(col.substitute, false) AS substitute,
                   coalesce(ld.split, false) AS split_load, col.column_subgroups AS column_subgroups,
                   (SELECT string_agg(sb.number::text, ',') FROM subgroup sb WHERE sb.group_id = g.group_id)
                       AS group_subgroups,
                   coalesce(col.columns, 0) AS columns, coalesce(col.own_columns, 0) AS own_columns,
                   coalesce(col.orphaned, 0) AS orphaned,
                   (SELECT max(e.updated_at) FROM journal_entry e WHERE e.gradebook_id = g.id) AS last_entry,
                   g.grade_scale AS own_scale, ds.grade_scale AS discipline_scale,
                   (SELECT jset.default_grade_scale FROM journal_setting jset) AS college_scale,
                   coalesce((SELECT jset.teachers_see_group_journals FROM journal_setting jset), false) AS group_view
            FROM cand
                     JOIN gradebook g ON g.id = cand.id
                     JOIN student_group sg ON sg.id = g.group_id
                     JOIN discipline d ON d.id = g.discipline_id
                     LEFT JOIN ld ON ld.id = g.id
                     LEFT JOIN col ON col.id = g.id
                     LEFT JOIN discipline_grade_scale ds ON ds.discipline_id = g.discipline_id
            """;

    /**
     * A teacher's gradebooks of the semester, as a set of ids: the curator's group, a load item of the teacher, a
     * pair the teacher teaches as scheduled (ACTIVE) or as a substitute whose access has not ended. Each branch
     * starts from an index on the teacher.
     */
    static final String TEACHER_CANDIDATES = """
            SELECT g.id FROM gradebook g JOIN student_group sg ON sg.id = g.group_id
            WHERE g.semester_id = :semesterId AND sg.curator_teacher_id = :teacherId
            UNION
            SELECT g.id FROM load_item_teacher lt
                     JOIN load_item li ON li.id = lt.load_item_id
                     JOIN gradebook g ON g.semester_id = li.semester_id AND g.group_id = li.group_id
                         AND g.discipline_id = li.discipline_id
            WHERE lt.teacher_id = :teacherId AND li.semester_id = :semesterId
            UNION
            SELECT c.gradebook_id FROM journal_column c JOIN gradebook g ON g.id = c.gradebook_id
            WHERE c.teacher_id = :teacherId AND c.kind = 'LESSON' AND g.semester_id = :semesterId
              AND (c.change_id IS NULL AND c.state = 'ACTIVE'
                   OR c.change_id IS NOT NULL AND c.slot_date >= :substituteSince)
            """;

    private static final String SEMESTER_CANDIDATES = "SELECT g.id FROM gradebook g WHERE g.semester_id = :semesterId";
    private static final String GROUP_CANDIDATES = SEMESTER_CANDIDATES + " AND g.group_id = :groupId";

    /** The teacher list's statement, for the IT that keeps its plan cost under PostgreSQL's JIT threshold. */
    public static String teacherListSql() {
        return LIST.formatted(TEACHER_CANDIDATES);
    }

    /** The admin's list of a whole semester, for the same IT. */
    public static String semesterListSql() {
        return LIST.formatted(SEMESTER_CANDIDATES);
    }

    static final String NOT_TEACHING = "Ви не викладаєте в цій групі в цьому семестрі.";

    private static final UUID NOBODY = new UUID(0, 0);

    private final EntityManager entityManager;
    private final JournalAccess journalAccess;
    private final JournalTime time;
    private final JournalColumnRepository columns;
    private final JournalEntryRepository entries;
    private final JournalStudentLabelRepository studentLabels;
    private final MarkService marks;
    private final LabelService labels;
    private final ContingentQueries contingent;
    private final CatalogQueries catalog;
    private final CalendarQueries calendar;
    private final CurrentUserService currentUser;
    private final JournalProperties properties;
    private final AccountingQueries accounting;

    @SuppressWarnings("java:S107") // читання журналу збирає дані з усіх своїх джерел
    GradebookReadService(EntityManager entityManager, JournalAccess journalAccess, JournalTime time,
                         JournalColumnRepository columns, JournalEntryRepository entries,
                         JournalStudentLabelRepository studentLabels, MarkService marks, LabelService labels,
                         ContingentQueries contingent, CatalogQueries catalog, CalendarQueries calendar,
                         CurrentUserService currentUser, JournalProperties properties,
                         AccountingQueries accounting) {
        this.entityManager = entityManager;
        this.journalAccess = journalAccess;
        this.time = time;
        this.columns = columns;
        this.entries = entries;
        this.studentLabels = studentLabels;
        this.marks = marks;
        this.labels = labels;
        this.contingent = contingent;
        this.catalog = catalog;
        this.calendar = calendar;
        this.currentUser = currentUser;
        this.properties = properties;
        this.accounting = accounting;
    }

    /**
     * {@code GET /api/me/journal/gradebooks/{id}}: the gradebook as the caller sees it, or only the ETag when the
     * client's {@code If-None-Match} still matches (the body is then {@code null}: 304).
     */
    public GradebookRead read(UUID gradebookId, String ifNoneMatch) {
        GradebookAccess access = journalAccess.resolve(gradebookId);
        BellTimes bells = time.bells(access);
        Now now = time.now();
        String etag = etag(access, bells, now);
        if (ifNoneMatch != null && matches(ifNoneMatch, etag)) {
            return new GradebookRead(etag, null);
        }
        return new GradebookRead(etag, build(access, bells, now));
    }

    /** The gradebook without the ETag dance (the CSV export). */
    public GradebookDto read(UUID gradebookId) {
        GradebookAccess access = journalAccess.resolve(gradebookId);
        return build(access, time.bells(access), time.now());
    }

    /**
     * {@code GET /api/me/journal/gradebooks?semesterId}: the gradebooks the caller owns, substitutes in or curates
     * (no linked teacher: none); {@code semesterId} empty = the active semester.
     */
    public List<GradebookSummaryDto> mine(UUID semesterId) {
        Optional<UUID> teacherId = currentUser.currentTeacher().map(TeacherRef::id);
        if (teacherId.isEmpty()) {
            return List.of();
        }
        return semester(semesterId).map(semester -> list(semester, TEACHER_CANDIDATES, Map.of(), teacherId.get(),
                false, false)).orElse(List.of());
    }

    /** {@code GET /api/admin/journal/gradebooks?semesterId&groupId}: every gradebook, role ADMIN. */
    public List<GradebookSummaryDto> all(UUID semesterId, UUID groupId) {
        return semester(semesterId).map(semester -> groupId == null
                ? list(semester, SEMESTER_CANDIDATES, Map.of(), null, true, false)
                : list(semester, GROUP_CANDIDATES, Map.of("groupId", groupId), null, true, false))
                .orElse(List.of());
    }

    /**
     * {@code GET /api/me/journal/groups/{groupId}/gradebooks?semesterId} (OWNER-FEEDBACK D-F2): every gradebook of
     * the group with the caller's role in it. A teacher of the group in the semester reads the others as VIEWER
     * while the setting {@code teachersSeeGroupJournals} is on (otherwise only the own ones); the curator reads all;
     * ADMIN reads all.
     *
     * @throws NotFoundException for an unknown group
     * @throws org.springframework.web.ErrorResponseException 403 {@code JOURNAL_NOT_OWNER} for a teacher who neither
     *         teaches nor curates the group in the semester
     */
    public List<GradebookSummaryDto> ofGroup(UUID groupId, UUID semesterId) {
        GroupInfo group = catalog.group(groupId).orElseThrow(() -> NotFoundException.of("Група", groupId));
        boolean admin = currentUser.require().isAdmin();
        Optional<UUID> teacherId = currentUser.currentTeacher().map(TeacherRef::id);
        if (!admin && teacherId.isEmpty()) {
            throw JournalProblems.notOwner(NOT_TEACHING);
        }
        Optional<SemesterInfo> semester = semester(semesterId);
        List<GradebookSummaryDto> listed = semester.map(found -> list(found, GROUP_CANDIDATES,
                Map.of("groupId", groupId), admin ? null : teacherId.get(), admin, true)).orElse(List.of());
        if (!admin && listed.isEmpty() && !teacherId.get().equals(group.curatorTeacherId())) {
            throw JournalProblems.notOwner(NOT_TEACHING);
        }
        return listed;
    }

    private Optional<SemesterInfo> semester(UUID semesterId) {
        return semesterId == null ? calendar.activeSemester() : calendar.semester(semesterId);
    }

    /**
     * The rows of the candidates with the caller's role in each ({@code groupView}: a teacher of the group gets
     * VIEWER in the others while the setting allows it; a row without a role is left out).
     */
    private List<GradebookSummaryDto> list(SemesterInfo semester, String candidates, Map<String, Object> filter,
                                           UUID teacherId, boolean admin, boolean groupView) {
        Query query = entityManager.createNativeQuery(LIST.formatted(candidates), Tuple.class)
                .setParameter("semesterId", semester.id())
                .setParameter("teacherId", teacherId == null ? NOBODY : teacherId)
                .setParameter("substituteSince", journalAccess.substituteSince());
        filter.forEach(query::setParameter);
        @SuppressWarnings("unchecked")
        List<Tuple> rows = query.getResultList();
        List<List<UUID>> ownersOf = new ArrayList<>(rows.size());
        for (Tuple row : rows) {
            Set<UUID> owners = new TreeSet<>(uuids(row.get("loaded")));
            owners.addAll(uuids(row.get("scheduled")));
            ownersOf.add(List.copyOf(owners));
        }
        // викладач групи: власник будь-якого журналу групи в семестрі (навантаження або пари за розкладом)
        boolean teachesGroup = groupView && teacherId != null
                && ownersOf.stream().anyMatch(owners -> owners.contains(teacherId));
        List<ListRow> listed = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            Tuple row = rows.get(i);
            List<UUID> owners = ownersOf.get(i);
            boolean owner = teacherId != null && owners.contains(teacherId);
            boolean curator = teacherId != null && teacherId.equals(uuid(row.get("curator_id")));
            boolean viewer = teachesGroup && bool(row.get("group_view"));
            GradebookAccess.roleOf(owner, admin, bool(row.get("substitute")), curator, viewer)
                    .ifPresent(role -> listed.add(new ListRow(row, role, owners)));
        }
        if (listed.isEmpty()) {
            return List.of();
        }
        Set<UUID> groupIds = listed.stream().map(r -> uuid(r.row().get("group_id"))).collect(Collectors.toSet());
        Map<UUID, TeacherRef> teachers = catalog.teacherRefs(listed.stream().flatMap(r -> r.owners().stream())
                .collect(Collectors.toSet()));
        Map<UUID, Integer> students = contingent.memberCounts(groupIds, semester.startsOn(), semester.endsOn());
        return listed.stream()
                .map(r -> summary(r, semester, teachers, students))
                .sorted(Comparator.comparing((GradebookSummaryDto s) -> s.group().code(), UkrainianOrder.NATURAL)
                        .thenComparing(s -> s.discipline().name(), UkrainianOrder.NATURAL))
                .toList();
    }

    private static GradebookSummaryDto summary(ListRow r, SemesterInfo semester, Map<UUID, TeacherRef> teachers,
                                               Map<UUID, Integer> students) {
        Tuple row = r.row();
        UUID group = uuid(row.get("group_id"));
        boolean split = bool(row.get("split_load"));
        List<Integer> subgroups = subgroupNumbers(integers(row.get("column_subgroups")), split,
                integers(row.get("group_subgroups")));
        long columnCount = r.role() == GradebookRole.SUBSTITUTE ? number(row.get("own_columns"))
                : number(row.get("columns"));
        GradeScale scale = EffectiveScale.of(text(row.get("own_scale")), text(row.get("discipline_scale")),
                text(row.get("college_scale"))).scale();
        return new GradebookSummaryDto(uuid(row.get("id")), semester.id(),
                new GroupRef(group, text(row.get("group_code")), (int) number(row.get("group_course"))),
                new DisciplineRef(uuid(row.get("discipline_id")), text(row.get("discipline_short")),
                        text(row.get("discipline_name")), text(row.get("discipline_color"))),
                teacherRefs(r.owners(), teachers), r.role(), split || !subgroups.isEmpty(), subgroups,
                students.getOrDefault(group, 0), (int) columnCount, (int) number(row.get("orphaned")),
                instant(row.get("last_entry")), number(row.get("revision")), scale);
    }

    private GradebookDto build(GradebookAccess access, BellTimes bells, Now now) {
        UUID gradebookId = access.gradebookId();
        List<ColumnRow> columnRows = columns.findAllWithChangeKind(gradebookId).stream()
                .map(row -> new ColumnRow((JournalColumn) row[0], (ChangeKind) row[1], (LessonLog) row[2]))
                .filter(row -> access.sees(row.column()))
                .filter(row -> row.column().getState() != ColumnState.HIDDEN || access.manages())
                .sorted(Comparator.comparing((ColumnRow row) -> row.column().date())
                        .thenComparingInt(row -> row.column().getPosition())
                        .thenComparingInt(row -> row.column().getSubgroupNumber()))
                .toList();
        Set<UUID> visibleColumns = columnRows.stream().map(row -> row.column().getId()).collect(Collectors.toSet());
        // клітинки читаємо проєкцією, не сутностями: 1800 сутностей у контексті персистентності коштують ~20 мс
        List<GradebookEntryDto> cells = entries.findRowsByGradebookId(gradebookId).stream()
                .map(GradebookReadService::entryRow)
                .filter(entry -> visibleColumns.contains(entry.columnId()))
                .toList();
        Map<UUID, Integer> entryCounts = new HashMap<>();
        cells.forEach(entry -> entryCounts.merge(entry.columnId(), 1, Integer::sum));

        List<GroupMember> members = contingent.members(access.groupId(), access.semesterStart(),
                access.semesterEnd());
        Set<UUID> studentIds = members.stream().map(member -> member.student().id())
                .collect(Collectors.toCollection(LinkedHashSet::new));
        Map<UUID, StudentStatus> statuses = contingent.statusesOn(studentIds, now.date());
        List<Integer> subgroups = subgroupNumbers(columnRows.stream().map(row -> row.column().getSubgroupNumber())
                .filter(number -> number > 0).toList(), access.split(), access.groupSubgroups());
        boolean split = access.split() || !subgroups.isEmpty();
        List<SubgroupSpan> assignments = split
                ? contingent.subgroupAssignments(access.semesterId(), access.groupId()) : List.of();

        Set<UUID> teacherIds = new HashSet<>(access.owners());
        columnRows.stream().map(row -> row.column().getTeacherId()).filter(Objects::nonNull).forEach(teacherIds::add);
        Map<UUID, TeacherRef> teachers = catalog.teacherRefs(teacherIds);

        List<GradebookColumnDto> columnDtos = columnRows.stream()
                .map(row -> columnDto(row, access, bells, now, teachers, entryCounts))
                .toList();
        List<GradebookStudentDto> students = students(members, statuses, assignments, split, access);
        List<StudentLabelDto> labelsOfStudents = studentLabels.findShownIn(gradebookId, access.groupId()).stream()
                .map(StudentLabelDto::of).toList();
        List<MarkDto> markDtos = new ArrayList<>(access.teacherId() == null ? marks.college()
                : marks.visibleTo(access.teacherId()));
        markDtos.addAll(marks.foreign(missing(markDtos.stream().map(MarkDto::id),
                cells.stream().map(GradebookEntryDto::markId))));
        List<LabelDto> labelDtos = new ArrayList<>(access.teacherId() == null ? labels.college()
                : labels.visibleTo(access.teacherId()));
        labelDtos.addAll(labels.foreign(missing(labelDtos.stream().map(LabelDto::id), Stream.of(
                cells.stream().map(GradebookEntryDto::labelId),
                columnRows.stream().map(row -> row.column().getLabelId()),
                labelsOfStudents.stream().map(StudentLabelDto::labelId)).flatMap(ids -> ids))));
        Instant lastEntry = cells.stream().map(GradebookEntryDto::updatedAt).filter(Objects::nonNull)
                .max(Comparator.naturalOrder()).orElse(null);
        GradebookSummaryDto summary = new GradebookSummaryDto(gradebookId, access.semesterId(), access.group(),
                access.discipline(), teacherRefs(access.owners(), teachers), access.role(), split, subgroups,
                students.size(), columnDtos.size(),
                (int) columnDtos.stream().filter(column -> column.state() == ColumnState.ORPHANED).count(),
                lastEntry, access.revision(), access.scale().scale());
        List<LessonLogDto> log = columnRows.stream().map(ColumnRow::log).filter(Objects::nonNull)
                .map(LessonLogDto::of).toList();
        // власник і адміністратор бачать усі стовпці (і приховані), тож для тих, хто змінює шкалу, це всі оцінки
        boolean hasGrades = cells.stream().anyMatch(entry -> entry.grade() != null);
        return new GradebookDto(summary, students, columnDtos,
                cells, log, markDtos, labelDtos,
                labelsOfStudents, access.writeNeedsReason(), access.revision(), accounting.hoursPerPair(),
                GradeScaleService.dto(access, hasGrades), access.writeSubgroups().stream().sorted().toList());
    }

    private GradebookColumnDto columnDto(ColumnRow row, GradebookAccess access, BellTimes bells, Now now,
                                         Map<UUID, TeacherRef> teachers, Map<UUID, Integer> entryCounts) {
        JournalColumn column = row.column();
        boolean lesson = column.getKind() == ColumnKind.LESSON;
        Optional<BellTimes.Slot> slot = lesson
                ? bells.slot(column.date().getDayOfWeek().getValue(), column.getSlotPair()) : Optional.empty();
        String reason = CellRules.readOnlyReason(access, column, now.date(), now.time(),
                slot.map(BellTimes.Slot::startsAt).orElse(null), properties.substituteAccessDays());
        LessonSnapshotDto snapshot = lesson ? new LessonSnapshotDto(column.getLessonId(), column.getLessonOrigin(),
                column.getLessonKind(), column.getTeacherId() == null ? null : teachers.get(column.getTeacherId()),
                Boolean.TRUE.equals(column.getOnline()), column.getChangeId(), row.changeKind()) : null;
        SlotDto movedFrom = column.getMovedFromDate() == null ? null
                : new SlotDto(column.getMovedFromDate(), column.getMovedFromPair());
        return new GradebookColumnDto(column.getId(), column.getKind(), column.getState(),
                column.getSubgroupNumber(), column.date(), column.getSlotPair(),
                slot.map(BellTimes.Slot::startsAt).orElse(null), slot.map(BellTimes.Slot::endsAt).orElse(null),
                column.getTitle(), column.getShortTitle(), column.getPosition(), snapshot, movedFrom,
                column.getLabelId(), column.isCountsInAverage(), reason == null, reason,
                entryCounts.getOrDefault(column.getId(), 0), column.getVersion(), column.getColour(),
                column.getColourMeaning());
    }

    private static List<GradebookStudentDto> students(List<GroupMember> members, Map<UUID, StudentStatus> statuses,
                                                      List<SubgroupSpan> assignments, boolean split,
                                                      GradebookAccess access) {
        Map<UUID, List<GroupMember>> byStudent = new LinkedHashMap<>();
        members.forEach(member -> byStudent.computeIfAbsent(member.student().id(), id -> new ArrayList<>())
                .add(member));
        List<GradebookStudentDto> students = new ArrayList<>();
        for (List<GroupMember> spans : byStudent.values()) {
            GroupMember first = spans.getFirst();
            LocalDate to = spans.stream().anyMatch(span -> span.to() == null) ? null
                    : spans.stream().map(GroupMember::to).max(Comparator.naturalOrder()).orElse(null);
            UUID studentId = first.student().id();
            students.add(new GradebookStudentDto(StudentNameDto.of(first.student()), students.size() + 1,
                    first.from(), to, spans.stream().map(span -> new MembershipPeriodDto(span.from(), span.to()))
                    .toList(), statuses.getOrDefault(studentId, StudentStatus.NOT_ENROLLED),
                    split ? CellRules.subgroupPeriods(assignments, studentId, access.disciplineId(),
                            access.semesterStart(), access.semesterEnd()) : List.of()));
        }
        return students;
    }

    /** A row of {@code JournalEntryRepository#findRowsByGradebookId}. */
    private static GradebookEntryDto entryRow(Object[] row) {
        return new GradebookEntryDto((UUID) row[0], (UUID) row[1], (UUID) row[2],
                row[3] == null ? null : ((Number) row[3]).intValue(), (UUID) row[4], (String) row[5], (UUID) row[6],
                (String) row[7], ((Number) row[8]).longValue(), (Instant) row[9], (String) row[10]);
    }

    /**
     * Ids the gradebook uses that the caller's dictionary lacks: another owner's marks and labels in its cells,
     * columns and student labels. ADMIN, the curator and a co-owner still read them (flagged {@code foreign}).
     */
    private static Set<UUID> missing(Stream<UUID> known, Stream<UUID> used) {
        Set<UUID> have = known.collect(Collectors.toSet());
        return used.filter(id -> id != null && !have.contains(id)).collect(Collectors.toCollection(TreeSet::new));
    }

    /** Subgroups in the columns, and the group's subgroups when the load splits the discipline. */
    static List<Integer> subgroupNumbers(Collection<Integer> inColumns, boolean splitByLoad,
                                         Collection<Integer> groupSubgroups) {
        TreeSet<Integer> numbers = new TreeSet<>(inColumns);
        if (splitByLoad) {
            numbers.addAll(groupSubgroups);
        }
        return List.copyOf(numbers);
    }

    private static List<TeacherRef> teacherRefs(Collection<UUID> ids, Map<UUID, TeacherRef> teachers) {
        return ids.stream().map(teachers::get).filter(Objects::nonNull)
                .sorted(Comparator.comparing(TeacherRef::shortName, UkrainianOrder.NATURAL)).toList();
    }

    /**
     * {@code "r<revision>-<hash>"}: the revision, the stamp of the gradebook's surroundings, the role and teacher of
     * the caller (another role sees another body), the owners (a teacher added to the load changes the header), the
     * subgroups the caller owns and whether the load is split (they decide {@code writeSubgroups} and the writable
     * columns, D-F2, and a swap of subgroups in the load changes neither the owners nor the stamp), the bell times,
     * the date (a substitute's access ends by date) and the pairs of today that have started (columns open at the
     * start of the pair).
     */
    String etag(GradebookAccess access, BellTimes bells, Now now) {
        String owners = access.owners().stream().map(UUID::toString).sorted().collect(Collectors.joining(","));
        String ownSubgroups = access.ownSubgroups().stream().sorted().map(String::valueOf)
                .collect(Collectors.joining(","));
        String facts = String.join("|", access.stamp(), access.role().name(), String.valueOf(access.teacherId()),
                owners, ownSubgroups, String.valueOf(access.split()), JournalTime.fingerprint(bells),
                now.date().toString(),
                String.valueOf(JournalTime.startedPairsToday(bells, now)),
                String.valueOf(properties.substituteAccessDays()));
        return "\"r" + access.revision() + "-" + sha256(facts).substring(0, 16) + "\"";
    }

    /** {@code If-None-Match}: a list of tags or {@code *}; a weak tag matches too. */
    static boolean matches(String ifNoneMatch, String etag) {
        return Stream.of(ifNoneMatch.split(",")).map(String::strip)
                .map(tag -> tag.startsWith("W/") ? tag.substring(2) : tag)
                .anyMatch(tag -> tag.equals("*") || tag.equals(etag));
    }

    private static String sha256(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** A read: the ETag and the body ({@code null}: not modified). */
    public record GradebookRead(String etag, GradebookDto body) {
    }

    private record ColumnRow(JournalColumn column, ChangeKind changeKind, LessonLog log) {
    }

    private record ListRow(Tuple row, GradebookRole role, List<UUID> owners) {
    }
}
