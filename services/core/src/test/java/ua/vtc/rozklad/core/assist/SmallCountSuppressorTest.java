package ua.vtc.rozklad.core.assist;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.LinkedHashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;

class SmallCountSuppressorTest {

    @Test
    void oneAndTwoAreSuppressedZeroAndThreeAreNot() {
        assertThat(SmallCountSuppressor.count(0)).isEqualTo(0L);
        assertThat(SmallCountSuppressor.count(1)).isEqualTo("<3");
        assertThat(SmallCountSuppressor.count(2)).isEqualTo("<3");
        assertThat(SmallCountSuppressor.count(3)).isEqualTo(3L);
        assertThat(SmallCountSuppressor.reportable(2)).isFalse();
        assertThat(SmallCountSuppressor.reportable(30)).isTrue();
    }

    @Test
    void smallCategoriesAreMergedIntoOthersAtTheEnd() {
        Map<String, Integer> counts = new LinkedHashMap<>();
        counts.put("бюджет", 18);
        counts.put("контракт", 2);
        counts.put("академвідпустка", 1);
        counts.put("пільга", 0);
        counts.put("цільове", 4);
        assertThat(SmallCountSuppressor.categories(counts)).containsExactly(
                Map.entry("бюджет", 18L), Map.entry("пільга", 0L), Map.entry("цільове", 4L), Map.entry("інші", 3L));
    }

    @Test
    void mergedOthersBelowThreeAreSuppressedToo() {
        Map<String, Integer> counts = new LinkedHashMap<>();
        counts.put("бюджет", 25);
        counts.put("контракт", 1);
        assertThat(SmallCountSuppressor.categories(counts))
                .containsExactly(Map.entry("бюджет", 25L), Map.entry("інші", "<3"));
    }

    @Test
    void anExistingOthersCategoryJoinsTheMergedOne() {
        Map<String, Long> counts = new LinkedHashMap<>();
        counts.put("інші", 2L);
        counts.put("контракт", 2L);
        counts.put("бюджет", 5L);
        assertThat(SmallCountSuppressor.categories(counts))
                .containsExactly(Map.entry("бюджет", 5L), Map.entry("інші", 4L));
    }

    @Test
    void noSmallCategoriesNoOthers() {
        assertThat(SmallCountSuppressor.categories(Map.of("бюджет", 7))).containsExactly(Map.entry("бюджет", 7L));
    }

    @Test
    void negativeCountsAreRejected() {
        assertThatThrownBy(() -> SmallCountSuppressor.count(-1)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> SmallCountSuppressor.categories(Map.of("x", -2)))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
