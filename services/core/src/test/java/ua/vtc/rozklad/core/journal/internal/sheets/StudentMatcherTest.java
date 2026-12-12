package ua.vtc.rozklad.core.journal.internal.sheets;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetLayout.StudentRow;
import ua.vtc.rozklad.core.journal.internal.sheets.StudentMatcher.Level;
import ua.vtc.rozklad.core.journal.internal.sheets.StudentMatcher.Match;

class StudentMatcherTest {

    private static final StudentRef OLEH = student("Вербовенко", "Олег", "Тарасович");
    private static final StudentRef MARIIA = student("Ясновичук", "Марія", "Іванівна");
    private static final StudentRef ILLIA = student("Лісодюк", "Ілля", "Петрович");
    private static final StudentRef OLENA_A = student("Зоренко", "Олена", "Андріївна");
    private static final StudentRef OLENA_B = student("Зоренко", "Олена", "Богданівна");
    private static final StudentRef NAZAR = student("Д'якон-Тихий", "Назар", null);
    private static final List<StudentRef> ROSTER = List.of(OLEH, MARIIA, ILLIA, OLENA_A, OLENA_B, NAZAR);

    @Test
    void matchesExactFullAndShortNames() {
        assertThat(one("Вербовенко Олег Тарасович")).extracting(Match::level, Match::studentId)
                .containsExactly(Level.EXACT, OLEH.id());
        assertThat(one("Ясновичук Марія")).extracting(Match::level, Match::studentId)
                .containsExactly(Level.EXACT, MARIIA.id());
    }

    @Test
    void matchesNormalisedSpellings() {
        assertThat(one("ВЕРБОВЕНКО  олег")).extracting(Match::level, Match::studentId)
                .containsExactly(Level.NORMALISED, OLEH.id());
        assertThat(one("Олег Вербовенко").studentId()).isEqualTo(OLEH.id());
        assertThat(one("Вербовенко О.Т.").studentId()).isEqualTo(OLEH.id());
        assertThat(one("Вербовенко О. Т.").studentId()).isEqualTo(OLEH.id());
        assertThat(one("Лiсодюк Iлля").studentId()).as("Latin i").isEqualTo(ILLIA.id());
        assertThat(one("Д’якон – Тихий Назар").studentId()).as("apostrophe and dash").isEqualTo(NAZAR.id());
        assertThat(one("Зоренко Олена Андріївна").level()).isEqualTo(Level.EXACT);
        assertThat(one("Зоренко О.А.").studentId()).isEqualTo(OLENA_A.id());
    }

    @Test
    void namesakesWithoutAMiddleNameNeedTheTeacher() {
        Match match = one("Зоренко Олена ");

        assertThat(match.level()).isEqualTo(Level.NONE);
        assertThat(match.candidates()).containsExactlyInAnyOrder(OLENA_A.id(), OLENA_B.id());
    }

    @Test
    void aTypoIsAFuzzyMatchToConfirm() {
        Match match = one("Вербовеко Олег");

        assertThat(match.level()).isEqualTo(Level.FUZZY);
        assertThat(match.studentId()).isEqualTo(OLEH.id());
        assertThat(match.similarity()).isGreaterThanOrEqualTo(StudentMatcher.FUZZY_MIN);
    }

    @Test
    void aStrangerIsUnmatched() {
        Match match = one("Петренко Василь");

        assertThat(match.level()).isEqualTo(Level.NONE);
        assertThat(match.studentId()).isNull();
    }

    @Test
    void aDuplicatedRowIsMergedIntoTheFirstAndAFuzzyRowOfATakenStudentIsDemoted() {
        List<Match> matches = StudentMatcher.match(List.of(new StudentRow(3, "Вербовенко Олег"),
                new StudentRow(4, "Ясновичук Марія"), new StudentRow(9, "вербовенко олег"),
                new StudentRow(10, "Ясновичк Марія")), ROSTER);

        assertThat(matches.get(0).mergedInto()).isNull();
        assertThat(matches.get(2).studentId()).isEqualTo(OLEH.id());
        assertThat(matches.get(2).mergedInto()).isEqualTo(3);
        assertThat(matches.get(3).level()).isEqualTo(Level.NONE);
        assertThat(matches.get(3).candidates()).containsExactly(MARIIA.id());
    }

    @Test
    void levenshteinCountsEdits() {
        assertThat(StudentMatcher.levenshtein("кіт", "кит")).isEqualTo(1);
        assertThat(StudentMatcher.levenshtein("", "абв")).isEqualTo(3);
        assertThat(StudentMatcher.ratio("абв", "абв")).isEqualTo(1.0);
    }

    private static Match one(String name) {
        return StudentMatcher.matchOne(new StudentRow(5, name), ROSTER);
    }

    private static StudentRef student(String last, String first, String middle) {
        return new StudentRef(UUID.nameUUIDFromBytes((last + first + middle).getBytes()), last, first, middle);
    }
}
