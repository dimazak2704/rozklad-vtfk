package ua.vtc.rozklad.core.journal.internal.sheets;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Set;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.internal.sheets.CellValues.Kind;

class CellValuesTest {

    private static final Set<String> MARKS = Set.of("н", "в", "на", "зар");

    @Test
    void readsGradesOnTheScaleOnly() {
        assertThat(CellValues.read("5", GradeScale.FIVE, MARKS).grade()).isEqualTo(5);
        assertThat(CellValues.read("7", GradeScale.FIVE, MARKS).kind()).isEqualTo(Kind.INVALID);
        assertThat(CellValues.read("11", GradeScale.TWELVE, MARKS).grade()).isEqualTo(11);
        assertThat(CellValues.read("0", GradeScale.HUNDRED, MARKS).grade()).isZero();
        assertThat(CellValues.read("4,5", GradeScale.FIVE, MARKS).kind()).isEqualTo(Kind.INVALID);
    }

    @Test
    void readsMarksWithTheirSheetSpellings() {
        assertThat(CellValues.read("Н", GradeScale.FIVE, MARKS).markCode()).isEqualTo("н");
        assertThat(CellValues.read("нб", GradeScale.FIVE, MARKS).markCode()).isEqualTo("н");
        assertThat(CellValues.read("н/б", GradeScale.FIVE, MARKS).markCode()).isEqualTo("н");
        assertThat(CellValues.read("зар.", GradeScale.FIVE, MARKS).markCode()).isEqualTo("зар");
        assertThat(CellValues.read("зар.", GradeScale.FIVE, Set.of("н")).kind()).isEqualTo(Kind.INVALID);
        assertThat(CellValues.read("Тарас", GradeScale.FIVE, MARKS).kind()).isEqualTo(Kind.INVALID);
        assertThat(CellValues.read("  ", GradeScale.FIVE, MARKS).kind()).isEqualTo(Kind.EMPTY);
    }

    @Test
    void onlyNumbersAndKnownMarkSpellingsAreAiSamples() {
        assertThat(CellValues.sample("5")).isTrue();
        assertThat(CellValues.sample("нб")).isTrue();
        assertThat(CellValues.sample("Іван")).isFalse();
        assertThat(CellValues.sample("Ліна")).isFalse();
        assertThat(CellValues.sample("1234")).isFalse();
        assertThat(CellValues.sample("")).isFalse();
    }
}
