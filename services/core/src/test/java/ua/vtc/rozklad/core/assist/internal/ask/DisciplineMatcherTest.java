package ua.vtc.rozklad.core.assist.internal.ask;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.catalog.DisciplineRef;

/** Short names, initials and word stems in any case; ties are ambiguous, generic words never match. */
class DisciplineMatcherTest {

    private static final DisciplineRef DB = ref("БД", "Бази даних");
    private static final DisciplineRef STP = ref("СТП", "Сучасні технології проєктування");
    private static final DisciplineRef ENGLISH = ref("Англ.мова", "Іноземна мова (англійська)");
    private static final DisciplineRef PROGRAMMING = ref("ОП", "Основи програмування");
    private static final DisciplineRef ECONOMICS = ref("ОЕ", "Основи економіки");
    private static final DisciplineRef UKRAINIAN = ref("Укр.мова", "Українська мова");
    private static final List<DisciplineRef> ALL = List.of(DB, STP, ENGLISH, PROGRAMMING, ECONOMICS, UKRAINIAN);

    private static DisciplineRef ref(String shortName, String name) {
        return new DisciplineRef(UUID.randomUUID(), shortName, name, null);
    }

    @Test
    void shortNamesAndInitialsWin() {
        assertThat(DisciplineMatcher.match("середній бал з бд", ALL).match()).isEqualTo(DB);
        assertThat(DisciplineMatcher.match("оцінки стп", ALL).match()).isEqualTo(STP);
        assertThat(DisciplineMatcher.match("пропуски з укр.мова", ALL).match()).isEqualTo(UKRAINIAN);
        assertThat(DisciplineMatcher.match("пропуски з англ. мова", ALL).match()).isNull();
    }

    @Test
    void stemsMatchAnyCase() {
        assertThat(DisciplineMatcher.match("двійки з бази даних", ALL).match()).isEqualTo(DB);
        assertThat(DisciplineMatcher.match("з англійської", ALL).match()).isEqualTo(ENGLISH);
        assertThat(DisciplineMatcher.match("з програмування", ALL).match()).isEqualTo(PROGRAMMING);
        assertThat(DisciplineMatcher.match("із сучасних технологій", ALL).match()).isEqualTo(STP);
        assertThat(DisciplineMatcher.match("з української", ALL).match()).isEqualTo(UKRAINIAN);
    }

    @Test
    void genericWordsAndUnknownTextMatchNothing() {
        DisciplineMatcher.Result basics = DisciplineMatcher.match("оцінки з основ", ALL);
        assertThat(basics.match()).isNull();
        assertThat(basics.ambiguous()).isEmpty();
        assertThat(DisciplineMatcher.match("хто пропускав сьогодні", ALL).match()).isNull();
        assertThat(DisciplineMatcher.match("", ALL).match()).isNull();
        assertThat(DisciplineMatcher.match("бд", List.of()).match()).isNull();
    }

    @Test
    void equalBestScoresAreAmbiguous() {
        DisciplineRef professional = ref("АМПС", "Англійська мова професійного спрямування");
        DisciplineMatcher.Result result = DisciplineMatcher.match("з англійської", List.of(ENGLISH, professional));
        assertThat(result.match()).isNull();
        assertThat(result.ambiguous()).containsExactlyInAnyOrder(ENGLISH, professional);
    }
}
