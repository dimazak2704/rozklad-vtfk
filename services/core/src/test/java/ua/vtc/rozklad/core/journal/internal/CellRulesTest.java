package ua.vtc.rozklad.core.journal.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.GradeScaleSource;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.contingent.GroupMember;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.contingent.SubgroupSpan;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumn.LessonLink;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.SubgroupPeriodDto;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/** Who may write which cell when (§4, §11.1, §11.2) and the effective subgroup periods of a student. */
class CellRulesTest {

    private static final UUID GRADEBOOK = UUID.randomUUID();
    private static final UUID ME = UUID.randomUUID();
    private static final UUID OTHER = UUID.randomUUID();
    private static final UUID DISCIPLINE = UUID.randomUUID();
    private static final UUID STUDENT = UUID.randomUUID();
    private static final LocalDate TODAY = LocalDate.of(2026, 11, 20);
    private static final LocalTime TEN = LocalTime.of(10, 0);
    private static final LocalDate SEMESTER_START = LocalDate.of(2026, 9, 1);
    private static final LocalDate SEMESTER_END = LocalDate.of(2026, 12, 30);

    @Test
    void theOwnerWritesAPairFromItsStart() {
        GradebookAccess owner = access(GradebookRole.OWNER);
        assertThat(reason(owner, pair(TODAY.minusDays(1), OTHER, null), null)).isNull();
        assertThat(reason(owner, pair(TODAY, OTHER, null), LocalTime.of(9, 40))).isNull();
        assertThat(reason(owner, pair(TODAY, OTHER, null), TEN)).as("starts right now").isNull();
        assertThat(reason(owner, pair(TODAY, OTHER, null), LocalTime.of(11, 0)))
                .isEqualTo(JournalProblems.PAIR_NOT_STARTED);
        assertThat(reason(owner, pair(TODAY.plusDays(1), OTHER, null), null))
                .isEqualTo(JournalProblems.PAIR_NOT_STARTED);
        assertThat(reason(owner, pair(TODAY, OTHER, null), null)).as("no bell time: the day is open").isNull();
        assertThat(reason(owner, JournalColumn.custom(GRADEBOOK, ColumnKind.MODULE, 0, TODAY.plusDays(7), 101),
                null)).as("own columns any time").isNull();
    }

    @Test
    void orphanedAndHiddenColumnsAreReadOnly() {
        JournalColumn orphan = pair(TODAY.minusDays(3), OTHER, null);
        orphan.orphan();
        assertThat(reason(access(GradebookRole.OWNER), orphan, null)).isEqualTo(JournalProblems.COLUMN_ORPHANED);
        assertThat(reason(access(GradebookRole.ADMIN), orphan, null)).isEqualTo(JournalProblems.COLUMN_ORPHANED);
    }

    @Test
    void aSubstituteWritesItsOwnPairsForFourteenDays() {
        GradebookAccess substitute = access(GradebookRole.SUBSTITUTE);
        UUID change = UUID.randomUUID();
        assertThat(reason(substitute, pair(TODAY.minusDays(14), ME, change), null)).isNull();
        assertThat(reason(substitute, pair(TODAY.minusDays(15), ME, change), null))
                .isEqualTo(JournalProblems.SUBSTITUTE_EXPIRED);
        assertThat(reason(substitute, pair(TODAY, OTHER, change), null)).isEqualTo(JournalProblems.READ_ONLY_ROLE);
        assertThat(reason(substitute, pair(TODAY, ME, null), null))
                .as("the scheduled pair is not a substitution").isEqualTo(JournalProblems.READ_ONLY_ROLE);
        assertThat(substitute.sees(pair(TODAY, OTHER, change))).isFalse();
        assertThat(substitute.sees(pair(TODAY, ME, change))).isTrue();
        // доступ заміни закінчується через 14 днів після пари (§11.2): стовпця вона більше не бачить
        assertThat(substitute.sees(pair(TODAY.minusDays(14), ME, change))).isTrue();
        assertThat(substitute.sees(pair(TODAY.minusDays(15), ME, change))).isFalse();
        assertThat(access(GradebookRole.OWNER).sees(pair(TODAY.minusDays(15), ME, change))).isTrue();
    }

    @Test
    void theCuratorOnlyReads() {
        assertThat(reason(access(GradebookRole.CURATOR), pair(TODAY.minusDays(1), OTHER, null), null))
                .isEqualTo(JournalProblems.READ_ONLY_ROLE);
    }

    @Test
    void rolesGoFromTheMostCapable() {
        assertThat(GradebookAccess.roleOf(true, true, true, true, true)).contains(GradebookRole.OWNER);
        assertThat(GradebookAccess.roleOf(false, true, true, true, true)).contains(GradebookRole.ADMIN);
        assertThat(GradebookAccess.roleOf(false, false, true, true, true)).contains(GradebookRole.SUBSTITUTE);
        assertThat(GradebookAccess.roleOf(false, false, false, true, true)).contains(GradebookRole.CURATOR);
        assertThat(GradebookAccess.roleOf(false, false, false, false, true)).contains(GradebookRole.VIEWER);
        assertThat(GradebookAccess.roleOf(false, false, false, false, false)).isEmpty();
    }

    @Test
    void aStudentBelongsToAColumnOnItsDateAndInItsSubgroup() {
        List<GroupMember> members = List.of(new GroupMember(student(), SEMESTER_START, LocalDate.of(2026, 10, 31)),
                new GroupMember(student(), LocalDate.of(2026, 11, 16), null));
        List<SubgroupSpan> subgroups = List.of(new SubgroupSpan(STUDENT, null, 1, SEMESTER_START, null),
                new SubgroupSpan(STUDENT, DISCIPLINE, 2, LocalDate.of(2026, 11, 18), null));

        assertThat(CellRules.inColumn(STUDENT, column(LocalDate.of(2026, 10, 1), 0), DISCIPLINE, members,
                subgroups)).isTrue();
        assertThat(CellRules.inColumn(STUDENT, column(LocalDate.of(2026, 11, 5), 0), DISCIPLINE, members,
                subgroups)).as("between two spans").isFalse();
        assertThat(CellRules.inColumn(STUDENT, column(LocalDate.of(2026, 11, 17), 1), DISCIPLINE, members,
                subgroups)).isTrue();
        assertThat(CellRules.inColumn(STUDENT, column(LocalDate.of(2026, 11, 19), 1), DISCIPLINE, members,
                subgroups)).as("moved to subgroup 2 of the discipline").isFalse();
        assertThat(CellRules.inColumn(STUDENT, column(LocalDate.of(2026, 11, 19), 2), DISCIPLINE, members,
                subgroups)).isTrue();
        assertThat(CellRules.inColumn(UUID.randomUUID(), column(LocalDate.of(2026, 10, 1), 0), DISCIPLINE,
                members, subgroups)).isFalse();
    }

    @Test
    void subgroupPeriodsFollowTheDisciplineOverTheDefault() {
        List<SubgroupSpan> subgroups = List.of(
                new SubgroupSpan(STUDENT, null, 1, SEMESTER_START, null),
                new SubgroupSpan(STUDENT, DISCIPLINE, 2, LocalDate.of(2026, 10, 1), LocalDate.of(2026, 10, 31)),
                new SubgroupSpan(STUDENT, UUID.randomUUID(), 2, LocalDate.of(2026, 11, 1), null),
                new SubgroupSpan(UUID.randomUUID(), null, 2, SEMESTER_START, null));

        assertThat(CellRules.subgroupPeriods(subgroups, STUDENT, DISCIPLINE, SEMESTER_START, SEMESTER_END))
                .containsExactly(new SubgroupPeriodDto(1, SEMESTER_START, LocalDate.of(2026, 9, 30)),
                        new SubgroupPeriodDto(2, LocalDate.of(2026, 10, 1), LocalDate.of(2026, 10, 31)),
                        new SubgroupPeriodDto(1, LocalDate.of(2026, 11, 1), SEMESTER_END));
        assertThat(CellRules.subgroupPeriods(List.of(), STUDENT, DISCIPLINE, SEMESTER_START, SEMESTER_END))
                .isEmpty();
    }

    private static String reason(GradebookAccess access, JournalColumn column, LocalTime startsAt) {
        return CellRules.readOnlyReason(access, column, TODAY, TEN, startsAt, 14);
    }

    private static JournalColumn pair(LocalDate date, UUID teacher, UUID change) {
        return JournalColumn.lesson(GRADEBOOK, date, 1, 0, new LessonLink(UUID.randomUUID(),
                change == null ? LessonOrigin.TEMPLATE : LessonOrigin.CHANGE, LessonKind.LECTURE, teacher, false,
                change));
    }

    private static JournalColumn column(LocalDate date, int subgroup) {
        return JournalColumn.lesson(GRADEBOOK, date, 1, subgroup, new LessonLink(UUID.randomUUID(),
                LessonOrigin.TEMPLATE, LessonKind.LECTURE, OTHER, false, null));
    }

    private static StudentRef student() {
        return new StudentRef(STUDENT, "Тестенко", "Олег", null);
    }

    private static GradebookAccess access(GradebookRole role) {
        return access(role, Set.of());
    }

    private static GradebookAccess access(GradebookRole role, Set<Integer> ownSubgroups) {
        return access(role, ownSubgroups, null);
    }

    private static GradebookAccess access(GradebookRole role, Set<Integer> ownSubgroups, Instant closedAt) {
        return new GradebookAccess(GRADEBOOK, UUID.randomUUID(), SEMESTER_START, SEMESTER_END, null,
                new GroupRef(UUID.randomUUID(), "4КІ1", 4), null,
                new DisciplineRef(DISCIPLINE, "СТП", "Сучасні технології проєктування", null), 0, role,
                UUID.randomUUID(), ME, "Тест", List.of(), false, List.of(1, 2), "stamp",
                JournalAccess.substituteSince(TODAY, 14),
                new GradebookAccess.EffectiveScale(GradeScale.FIVE, GradeScaleSource.COLLEGE), 0, ownSubgroups,
                closedAt, closedAt == null ? null : "Кренцін М.Д.");
    }

    @Test
    void theGradeScaleIsTheGradebooksAndIsExplainedInUkrainian() {
        assertThat(CellRules.gradeOutOfScale(7, GradeScale.FIVE)).isEqualTo("Оцінка — ціле число від 1 до 5.");
        assertThat(CellRules.gradeOutOfScale(0, GradeScale.FIVE)).isEqualTo("Оцінка — ціле число від 1 до 5.");
        assertThat(CellRules.gradeOutOfScale(5, GradeScale.FIVE)).isNull();
        assertThat(CellRules.gradeOutOfScale(1, GradeScale.FIVE)).isNull();
        assertThat(CellRules.gradeOutOfScale(null, GradeScale.FIVE)).isNull();
        assertThat(CellRules.gradeOutOfScale(7, GradeScale.TWELVE)).isNull();
        assertThat(CellRules.gradeOutOfScale(13, GradeScale.TWELVE)).isEqualTo("Оцінка — ціле число від 1 до 12.");
        assertThat(CellRules.gradeOutOfScale(0, GradeScale.HUNDRED)).isNull();
        assertThat(CellRules.gradeOutOfScale(101, GradeScale.HUNDRED))
                .isEqualTo("Оцінка — ціле число від 0 до 100.");
    }

    @Test
    void aClosedStatementLocksEveryColumnForEveryWriter() {
        Instant closedAt = Instant.parse("2026-12-20T10:00:00Z");
        JournalColumn past = column(TODAY.minusDays(1), 0);

        assertThat(reason(access(GradebookRole.OWNER, Set.of(), closedAt), past, null))
                .isEqualTo(JournalProblems.FINALS_LOCKED);
        assertThat(reason(access(GradebookRole.ADMIN, Set.of(), closedAt), past, null))
                .isEqualTo(JournalProblems.FINALS_LOCKED);
        assertThat(reason(access(GradebookRole.CURATOR, Set.of(), closedAt), past, null))
                .as("a reader still reads only").isEqualTo(JournalProblems.READ_ONLY_ROLE);
        assertThat(reason(access(GradebookRole.OWNER, Set.of(), null), past, null)).isNull();
    }

    @Test
    void anOwnerOfSomeSubgroupsWritesOnlyTheirColumnsAndStudents() {
        GradebookAccess secondOnly = access(GradebookRole.OWNER, Set.of(2));
        assertThat(secondOnly.writeSubgroups()).containsExactly(2);
        assertThat(CellRules.readOnlyReason(secondOnly, column(TODAY.minusDays(1), 1), TODAY, TEN, null, 14))
                .isEqualTo(JournalProblems.OTHER_SUBGROUP);
        assertThat(CellRules.readOnlyReason(secondOnly, column(TODAY.minusDays(1), 2), TODAY, TEN, null, 14)).isNull();
        assertThat(CellRules.readOnlyReason(secondOnly, column(TODAY.minusDays(1), 0), TODAY, TEN, null, 14)).isNull();

        List<SubgroupSpan> spans = List.of(new SubgroupSpan(STUDENT, null, 1, SEMESTER_START, null));
        assertThat(CellRules.inOwnSubgroups(STUDENT, column(TODAY.minusDays(1), 0), DISCIPLINE, secondOnly.writeSubgroups(),
                spans)).as("a subgroup-1 student in a whole-group column").isFalse();
        assertThat(CellRules.inOwnSubgroups(STUDENT, column(TODAY.minusDays(1), 0), DISCIPLINE, Set.of(1), spans)).isTrue();
        assertThat(CellRules.inOwnSubgroups(STUDENT, column(TODAY.minusDays(1), 0), DISCIPLINE, Set.of(), List.of()))
                .as("no limit").isTrue();

        assertThat(access(GradebookRole.OWNER, Set.of(0, 2)).writeSubgroups()).as("teaches the whole group").isEmpty();
        assertThat(access(GradebookRole.ADMIN, Set.of(2)).writeSubgroups()).isEmpty();
        assertThat(CellRules.readOnlyReason(access(GradebookRole.VIEWER), column(TODAY.minusDays(1), 0), TODAY, TEN, null, 14))
                .isEqualTo(JournalProblems.READ_ONLY_ROLE);
    }

    @Test
    void anOwnerOfOneSubgroupWritesTheOtherSubgroupsPairItSubstitutesWhileTheAccessLasts() {
        GradebookAccess firstOnly = access(GradebookRole.OWNER, Set.of(1));
        JournalColumn standIn = JournalColumn.lesson(GRADEBOOK, TODAY.minusDays(1), 3, 2, new LessonLink(
                UUID.randomUUID(), LessonOrigin.CHANGE, LessonKind.LECTURE, ME, false, UUID.randomUUID()));
        JournalColumn oldStandIn = JournalColumn.lesson(GRADEBOOK, TODAY.minusDays(15), 3, 2, new LessonLink(
                UUID.randomUUID(), LessonOrigin.CHANGE, LessonKind.LECTURE, ME, false, UUID.randomUUID()));
        JournalColumn someoneElses = JournalColumn.lesson(GRADEBOOK, TODAY.minusDays(1), 4, 2, new LessonLink(
                UUID.randomUUID(), LessonOrigin.CHANGE, LessonKind.LECTURE, OTHER, false, UUID.randomUUID()));

        assertThat(reason(firstOnly, standIn, null)).isNull();
        assertThat(firstOnly.writeSubgroups(standIn)).as("stands in for the pair's teacher").isEmpty();
        assertThat(reason(firstOnly, oldStandIn, null)).isEqualTo(JournalProblems.SUBSTITUTE_EXPIRED);
        assertThat(firstOnly.writeSubgroups(oldStandIn)).containsExactly(1);
        assertThat(reason(firstOnly, someoneElses, null)).isEqualTo(JournalProblems.OTHER_SUBGROUP);
    }

    @Test
    void subgroupsAreNamedInUkrainian() {
        assertThat(EntryBatchService.subgroupsText(Set.of(2))).isEqualTo("підгрупу 2");
        assertThat(EntryBatchService.subgroupsText(Set.of(3, 1))).isEqualTo("підгрупи 1, 3");
    }
}
