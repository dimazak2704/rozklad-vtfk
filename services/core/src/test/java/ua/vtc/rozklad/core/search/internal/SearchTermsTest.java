package ua.vtc.rozklad.core.search.internal;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

class SearchTermsTest {

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", " ", "к", "  к  ", "'", "''"})
    void tooShortOrWordlessQueriesFindNothing(String query) {
        assertThat(SearchTerms.parse(query)).isEmpty();
    }

    @Test
    void aOneWordQueryRepeatsTheWordAndIsLowercased() {
        SearchTerms terms = SearchTerms.parse("  Ко ").orElseThrow();
        assertThat(terms.typed().first()).isEqualTo("ко");
        assertThat(terms.typed().second()).isEqualTo("ко");
        assertThat(terms.typed().prefix(1)).isEqualTo("ко%");
        assertThat(terms.typed().wordStart(2)).isEqualTo("% ко%");
        // no Latin letters: the layout reading is the typed one
        assertThat(terms.layout()).isEqualTo(terms.typed());
    }

    @Test
    void twoWordsAreKeptAndTheRestIsIgnored() {
        SearchTerms terms = SearchTerms.parse("Тестенко Олег Петрович").orElseThrow();
        assertThat(terms.typed().first()).isEqualTo("тестенко");
        assertThat(terms.typed().second()).isEqualTo("олег");
    }

    @Test
    void theEnglishLayoutIsReadAsUkrainian() {
        SearchTerms terms = SearchTerms.parse("rj").orElseThrow();
        assertThat(terms.typed().first()).isEqualTo("rj");
        assertThat(terms.layout().first()).isEqualTo("ко");
    }

    @Test
    void apostrophesAreDroppedLikeInTheIndexExpression() {
        assertThat(SearchTerms.parse("Комп'ют").orElseThrow().typed().first()).isEqualTo("компют");
    }

    @Test
    void aGroupCodeWithLatinLookalikesGetsACodeReading() {
        SearchTerms terms = SearchTerms.parse("4ki1").orElseThrow();
        assertThat(terms.code().first()).isEqualTo("4кі1");
        assertThat(terms.code().second()).isEqualTo("4кі1");

        SearchTerms withDiscipline = SearchTerms.parse("4ki1 сучасні").orElseThrow();
        assertThat(withDiscipline.code().first()).isEqualTo("4кі1");
        assertThat(withDiscipline.code().second()).isEqualTo("сучасні");
    }

    @Test
    void aWordThatIsNotACodeKeepsTheTypedReading() {
        SearchTerms terms = SearchTerms.parse("Сучасні").orElseThrow();
        assertThat(terms.code()).isEqualTo(terms.typed());
    }

    @Test
    void likeWildcardsMatchOnlyThemselves() {
        SearchTerms terms = SearchTerms.parse("50%_\\x").orElseThrow();
        assertThat(terms.typed().prefix(1)).isEqualTo("50\\%\\_\\\\x%");
    }
}
