package ua.vtc.rozklad.core.classroom.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.classroom.internal.ClassroomNames.Values;

/** Course names and sections from the admin's templates, their validation and the academic year. */
class ClassroomNamesTest {

    private static final Values STP = new Values("Сучасні технології проєктування", "СТП", "4КІ1", "2026/27",
            "I семестр 2026/2027");
    private static final String DEFAULT = "{discipline} · {group} · {years}";

    @Test
    void theDefaultTemplateGivesDisciplineGroupAndYears() {
        assertThat(ClassroomNames.name(DEFAULT, STP, DEFAULT))
                .isEqualTo("Сучасні технології проєктування · 4КІ1 · 2026/27");
        assertThat(ClassroomNames.section("{group}", STP)).isEqualTo("4КІ1");
    }

    @Test
    void everyPlaceholderIsFilledAndSpacesCollapse() {
        assertThat(ClassroomNames.name("  {disciplineShort}   {group}  ({semester}) ", STP, DEFAULT))
                .isEqualTo("СТП 4КІ1 (I семестр 2026/2027)");
    }

    @Test
    void aMissingValueLeavesNoDanglingSeparatorAndAnEmptyNameFallsBack() {
        Values noYears = new Values("Веб-програмування", "ВП", "3КІ1", "", "");
        assertThat(ClassroomNames.name(DEFAULT, noYears, DEFAULT)).isEqualTo("Веб-програмування · 3КІ1");
        assertThat(ClassroomNames.name("{semester}", noYears, DEFAULT)).isEqualTo("Веб-програмування · 3КІ1");
        assertThat(ClassroomNames.section("", STP)).isNull();
        assertThat(ClassroomNames.section("{semester}", noYears)).isNull();
    }

    @Test
    void namesAndSectionsKeepGooglesLimits() {
        Values longName = new Values("Д".repeat(800), "Д", "4КІ1", "2026/27", "");
        assertThat(ClassroomNames.name("{discipline}", longName, DEFAULT)).hasSize(ClassroomNames.NAME_MAX);
        assertThat(ClassroomNames.section("{discipline} {discipline} {discipline} {discipline}", longName))
                .hasSize(ClassroomNames.SECTION_MAX);
    }

    @Test
    void aValueWithDollarsOrBackslashesIsTakenLiterally() {
        Values odd = new Values("C$1 \\ мова", "C", "4КІ1", "2026/27", "");
        assertThat(ClassroomNames.name("{discipline}", odd, DEFAULT)).isEqualTo("C$1 \\ мова");
    }

    @Test
    void templatesWithUnknownPlaceholdersStrayBracesOrUrlsAreRefused() {
        assertThat(ClassroomNames.problems(DEFAULT, true)).isEmpty();
        assertThat(ClassroomNames.problems("Клас {group}", true)).isEmpty();
        assertThat(ClassroomNames.problems("{teacher} {group}", true)).singleElement().asString()
                .contains("{teacher}");
        assertThat(ClassroomNames.problems("{group", true)).singleElement().asString().contains("Фігурні");
        assertThat(ClassroomNames.problems("{group} https://example.test", true)).singleElement().asString()
                .contains("посилання");
        assertThat(ClassroomNames.problems("www.example.test", true)).isNotEmpty();
        assertThat(ClassroomNames.problems("  ", true)).singleElement().asString().contains("порожнім");
        assertThat(ClassroomNames.problems("", false)).isEmpty();
    }

    @Test
    void theAcademicYearIsShortenedOrDerivedFromTheSemesterStart() {
        assertThat(ClassroomNames.years("2026/2027", null)).isEqualTo("2026/27");
        assertThat(ClassroomNames.years("2026-2027 н.р.", null)).isEqualTo("2026/27");
        assertThat(ClassroomNames.years("2026/27", null)).isEqualTo("2026/27");
        assertThat(ClassroomNames.years("Поточний", null)).isEqualTo("Поточний");
        assertThat(ClassroomNames.years(null, LocalDate.of(2026, 9, 1))).isEqualTo("2026/27");
        assertThat(ClassroomNames.years(null, LocalDate.of(2027, 1, 20))).isEqualTo("2026/27");
        assertThat(ClassroomNames.years(" ", LocalDate.of(2099, 9, 1))).isEqualTo("2099/00");
        assertThat(ClassroomNames.years(null, null)).isEmpty();
    }
}
