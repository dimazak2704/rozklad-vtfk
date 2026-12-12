package ua.vtc.rozklad.core.curator.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

/** The pure rules of excuse changes: the {@code If-Match} forms and the date range. */
class ExcuseServiceTest {

    @Test
    void ifMatchAcceptsStrongWeakAndBareVersions() {
        assertThat(ExcuseService.version("\"3\"")).isEqualTo(3);
        assertThat(ExcuseService.version("W/\"12\"")).isEqualTo(12);
        assertThat(ExcuseService.version(" 0 ")).isZero();
    }

    @Test
    void aMissingIfMatchIs428AndGarbageIs400() {
        assertThatThrownBy(() -> ExcuseService.version(null)).isInstanceOfSatisfying(ErrorResponseException.class,
                e -> {
                    assertThat(e.getStatusCode()).isEqualTo(HttpStatus.PRECONDITION_REQUIRED);
                    assertThat(e.getBody().getProperties()).containsEntry("code", "IF_MATCH_REQUIRED");
                });
        assertThatThrownBy(() -> ExcuseService.version("  ")).isInstanceOf(ErrorResponseException.class);
        assertThatThrownBy(() -> ExcuseService.version("\"abc\"")).isInstanceOf(FieldValidationException.class);
        assertThatThrownBy(() -> ExcuseService.version("*")).isInstanceOf(FieldValidationException.class);
    }

    @Test
    void datesMustNotRunBackwardsNorExceedAYear() {
        LocalDate start = LocalDate.of(2026, 10, 1);
        assertThatCode(() -> ExcuseService.validateDates(start, start)).doesNotThrowAnyException();
        assertThatCode(() -> ExcuseService.validateDates(start, start.plusDays(366))).doesNotThrowAnyException();
        assertThatThrownBy(() -> ExcuseService.validateDates(start, start.plusDays(367)))
                .isInstanceOf(FieldValidationException.class);
        assertThatThrownBy(() -> ExcuseService.validateDates(start, start.minusDays(1)))
                .isInstanceOf(FieldValidationException.class);
    }
}
