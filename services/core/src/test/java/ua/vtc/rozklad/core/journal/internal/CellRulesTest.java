package ua.vtc.rozklad.core.journal.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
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
        assertThat(GradebookAccess.roleOf(true, true, true, true)).contains(GradebookRole.OWNER);
        assertThat(GradebookAccess.roleOf(false, true, true, true)).contains(GradebookRole.ADMIN);
        assertThat(GradebookAccess.roleOf(false, false, true, true)).contains(GradebookRole.SUBSTITUTE);
        assertThat(GradebookAccess.roleOf(false, false, false, true)).contains(GradebookRole.CURATOR);
        assertThat(GradebookAccess.roleOf(false, false, false, false)).isEmpty();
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
        return new GradebookAccess(GRADEBOOK, UUID.randomUUID(), SEMESTER_START, SEMESTER_END, null,
                new GroupRef(UUID.randomUUID(), "4КІ1", 4), null,
                new DisciplineRef(DISCIPLINE, "СТП", "Сучасні технології проєктування", null), 0, role,
                UUID.randomUUID(), ME, "Тест", List.of(), false, List.of(1, 2), "stamp",
                JournalAccess.substituteSince(TODAY, 14));
    }

    @Test
    void theGradeScaleComesFromTheSettingsAndIsExplainedInUkrainian() {
        JournalProperties fivePoint = new JournalProperties(1, 5, 14, java.time.Duration.ofDays(30));

        assertThat(CellRules.gradeOutOfScale(7, fivePoint)).isEqualTo("Оцінка — ціле число від 1 до 5.");
        assertThat(CellRules.gradeOutOfScale(0, fivePoint)).isEqualTo("Оцінка — ціле число від 1 до 5.");
        assertThat(CellRules.gradeOutOfScale(5, fivePoint)).isNull();
        assertThat(CellRules.gradeOutOfScale(1, fivePoint)).isNull();
        assertThat(CellRules.gradeOutOfScale(null, fivePoint)).isNull();
        assertThat(CellRules.gradeOutOfScale(7, JournalProperties.defaults())).isNull();
        assertThat(CellRules.gradeOutOfScale(13, JournalProperties.defaults()))
                .isEqualTo("Оцінка — ціле число від 1 до 12.");
    }
}
