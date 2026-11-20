package ua.vtc.rozklad.core.assist.internal.masking;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.BufferedReader;
import java.io.StringReader;
import org.junit.jupiter.api.Test;

class DiminutivesTest {

    @Test
    void builtInDictionaryLoadsWithNormalisedKeys() {
        Diminutives builtIn = Diminutives.builtIn();
        assertThat(builtIn.size()).isGreaterThan(80);
        assertThat(builtIn.of("олександр")).contains("саша", "сашко", "олесь");
        assertThat(builtIn.of("в'ячеслав")).contains("слава");
        assertThat(builtIn.of("невідоме")).isEmpty();
    }

    @Test
    void parsesCommentsBlankLinesAndApostrophes() throws Exception {
        Diminutives parsed = Diminutives.parse(new BufferedReader(new StringReader("""
                # коментар

                В’ЯЧЕСЛАВ: Слава, славко , в'ячеслав
                """)));
        assertThat(parsed.of("в'ячеслав")).containsExactlyInAnyOrder("слава", "славко");
    }

    @Test
    void aLineWithoutColonFailsWithItsNumber() {
        assertThatThrownBy(() -> Diminutives.parse(new BufferedReader(new StringReader("олег\n"))))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("line 1");
    }

    @Test
    void normalFormFoldsCaseApostrophesAndMixedScripts() {
        assertThat(NameText.normalize("П’ЯТНИЧУК")).isEqualTo("п'ятничук");
        assertThat(NameText.normalize("Kоваль")).isEqualTo("коваль");
        assertThat(NameText.normalize("Koval")).isEqualTo("koval");
        assertThat(Transliteration.of("щербак")).isEqualTo("shcherbak");
        assertThat(Transliteration.of("згурський")).isEqualTo("zghurskyi");
        assertThat(Transliteration.of("єва")).isEqualTo("yeva");
    }
}
