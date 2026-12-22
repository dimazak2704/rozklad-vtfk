package ua.vtc.rozklad.core.catalog.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;

/** Scoring tiers of the global search (UI.md «wow» 3), the same as web/src/lib/search.ts. */
class SearchMatcherTest {

    @Test
    void latinGroupCodeIsAnExactMatch() {
        assertThat(score("4ki1", "4КІ1")).isEqualTo(100);
        assertThat(score("4 КІ 1", "4КІ1")).isEqualTo(100);
        assertThat(score("4КИ1", "4КІ1")).isEqualTo(100);
    }

    @Test
    void beginningOfASurnameIsAPrefixMatch() {
        assertThat(score("кренц", "Кренцін М.Д.")).isEqualTo(90);
        assertThat(score("Кренцін", "Кренцін М.Д.")).isEqualTo(90);
    }

    @Test
    void numericQueryMatchesWholeRoomNumberOnly() {
        assertThat(score("6", "6")).isEqualTo(100);
        assertThat(score("6", "ауд. 6")).isEqualTo(80);
        assertThat(score("6", "16")).isZero();
        assertThat(score("6", "4КІ6")).isZero();
    }

    @Test
    void typosAreToleratedForLongerQueries() {
        assertThat(score("кренцин", "Кренцін М.Д.")).isEqualTo(40);
        assertThat(score("непийвда", "Непийвода М.В.")).isEqualTo(40);
        assertThat(score("кре", "Кравчук")).isZero();
    }

    /** One missing letter is one typo, whether the name is typed to its end or not. */
    @Test
    void aDroppedLetterIsOneTypo() {
        assertThat(score("стхова", "Стахова О.А.")).isEqualTo(40);
        assertThat(score("стахва", "Стахова О.А.")).isEqualTo(40);
        assertThat(score("крнцін", "Кренцін М.Д.")).isEqualTo(40);
        assertThat(score("крнц", "Кренцін М.Д.")).isEqualTo(40);
        assertThat(score("стхва", "Стахова О.А.")).as("two typos in a short query").isZero();
        assertThat(score("стол", "Стахова О.А.")).isZero();
        assertThat(score("кравч", "Кренцін М.Д.")).isZero();
    }

    @Test
    void englishKeyboardLayoutIsUnderstood() {
        assertThat(SearchMatcher.queryVariants("rhtyw")).contains("кренц");
        assertThat(score("rhtyw", "Кренцін М.Д.")).isEqualTo(90);
    }

    /** «4кі2» with the English layout is «4rs2»; read phonetically it is one letter away from 4РТ2. */
    @Test
    void aGroupCodeInTheEnglishLayoutFindsThatGroupFirst() {
        assertThat(score("4rs2", "4КІ2")).isEqualTo(100);
        assertThat(score("4rs2", "4РТ2")).isEqualTo(40);
        assertThat(score("1rs", "1КІ1")).isEqualTo(90);
        assertThat(score("4ki2", "4КІ2")).isEqualTo(100);
    }

    @Test
    void aGroupCodeWithoutOneLetterNeedsTheSameCourseAndNumber() {
        assertThat(score("4к2", "4КІ2")).isEqualTo(40);
        assertThat(score("4і2", "4КІ2")).isEqualTo(40);
        assertThat(score("4к2", "4КІ1")).isZero();
        assertThat(score("4к2", "3КІ2")).isZero();
        assertThat(score("4у2", "4КІ2")).isZero();
    }

    @Test
    void containsAndWordStartAreBetweenPrefixAndFuzzy() {
        assertThat(score("мова", "Укр. мова")).isEqualTo(80);
        assertThat(score("мова", "Укрмова")).isEqualTo(60);
    }

    @Test
    void separatorsOnlyQueryMatchesNothing() {
        assertThat(SearchMatcher.score(SearchMatcher.queryVariants("..."), List.of("6"))).isZero();
    }

    @Test
    void editDistanceStopsAboveTheLimit() {
        assertThat(SearchMatcher.editDistance("кренцин", "кренцін", 2)).isEqualTo(1);
        assertThat(SearchMatcher.editDistance("ab", "ba", 1)).isEqualTo(1);
        assertThat(SearchMatcher.editDistance("abcdef", "uvwxyz", 2)).isEqualTo(3);
    }

    private static int score(String query, String candidate) {
        return SearchMatcher.score(SearchMatcher.queryVariants(query), List.of(candidate));
    }
}
