package ua.vtc.rozklad.core.reports.internal;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** Download names stay readable and safe on Windows, macOS, phones and in {@code Content-Disposition}. */
class DocumentRendererTest {

    @Test
    void reservedAndControlCharactersBecomeSingleSpaces() {
        assertThat(DocumentRenderer.fileBaseName("Список групи 4КІ1 на 20.11.2026"))
                .isEqualTo("Список групи 4КІ1 на 20.11.2026");
        assertThat(DocumentRenderer.fileBaseName("Звіт: \"жовтень\" / 4КІ1\t\n*?<>|"))
                .isEqualTo("Звіт жовтень 4КІ1");
        assertThat(DocumentRenderer.fileBaseName("..\\..\\secret")).isEqualTo("secret");
    }

    @Test
    void anEmptyOrHugeNameIsReplacedOrCut() {
        assertThat(DocumentRenderer.fileBaseName(" /// ")).isEqualTo("document");
        assertThat(DocumentRenderer.fileBaseName("я".repeat(400))).hasSize(150);
    }
}
