package ua.vtc.rozklad.core.reports;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import java.time.YearMonth;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.shared.error.FieldErrorDto;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

/** Parameters of a report request and the report model's invariants. */
class ReportParamsTest {

    private static final UUID GROUP = UUID.fromString("0190f0a0-0000-7000-8000-000000000001");
    private static final List<ReportParam> SPECS = List.of(
            ReportParam.required("groupId", ReportParamType.GROUP, "Група"),
            ReportParam.optional("date", ReportParamType.DATE, "Станом на"),
            ReportParam.optional("month", ReportParamType.MONTH, "Місяць"),
            ReportParam.optional("note", ReportParamType.TEXT, "Примітка"));

    @Test
    void valuesAreParsedIntoCanonicalTextInDefinitionOrder() {
        Map<String, String> raw = new LinkedHashMap<>();
        raw.put("month", " 2026-11 ");
        raw.put("groupId", GROUP.toString().toUpperCase());
        raw.put("date", "2026-11-20");

        ReportParams params = ReportParams.parse(SPECS, raw);

        assertThat(params.asMap()).containsExactly(Map.entry("groupId", GROUP.toString()),
                Map.entry("date", "2026-11-20"), Map.entry("month", "2026-11"));
        assertThat(params.requireId("groupId")).isEqualTo(GROUP);
        assertThat(params.requireDate("date")).isEqualTo(LocalDate.of(2026, 11, 20));
        assertThat(params.month("month")).contains(YearMonth.of(2026, 11));
        assertThat(params.text("note")).isEmpty();
        assertThat(params.has("date")).isTrue();
    }

    @Test
    void everyProblemIsReportedAtOnceAgainstItsField() {
        Map<String, String> raw = Map.of("date", "20.11.2026", "month", "2026-13", "extra", "x",
                "note", "я".repeat(ReportParams.MAX_TEXT + 1));

        assertThatThrownBy(() -> ReportParams.parse(SPECS, raw))
                .isInstanceOfSatisfying(FieldValidationException.class, e -> assertThat(e.getErrors())
                        .extracting(FieldErrorDto::field)
                        .containsExactly("date", "extra", "groupId", "month", "note"));
    }

    @Test
    void shortUuidFormsAreRefused() {
        assertThatThrownBy(() -> ReportParams.parse(SPECS, Map.of("groupId", "1-1-1-1-1")))
                .isInstanceOf(FieldValidationException.class);
    }

    @Test
    void blankOptionalValuesAreAbsentAndANullBodyIsEmpty() {
        ReportParams params = ReportParams.parse(SPECS, Map.of("groupId", GROUP.toString(), "date", "  "));

        assertThat(params.has("date")).isFalse();
        assertThatThrownBy(() -> ReportParams.parse(SPECS, null)).isInstanceOf(FieldValidationException.class);
        assertThat(ReportParams.parse(List.of(), null).asMap()).isEmpty();
    }

    @Test
    void withFillsADefaultAndKeepsTheOrder() {
        ReportParams params = ReportParams.parse(SPECS, Map.of("groupId", GROUP.toString(), "month", "2026-10"))
                .with("date", LocalDate.of(2026, 11, 20));

        assertThat(params.asMap()).containsExactly(Map.entry("groupId", GROUP.toString()),
                Map.entry("date", "2026-11-20"), Map.entry("month", "2026-10"));
        assertThatThrownBy(() -> params.with("unknown", "x")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> params.with("date", "tomorrow")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void kindsFormatsAndTargetsGuardTheirShape() {
        assertThat(ReportKind.isValid("group-roster")).isTrue();
        assertThat(ReportKind.isValid("Group")).isFalse();
        assertThat(ReportKind.isValid("../x")).isFalse();
        assertThatThrownBy(() -> ReportKind.of("x")).isInstanceOf(IllegalArgumentException.class);
        assertThat(ReportFormat.parse(" PDF ")).contains(ReportFormat.PDF);
        assertThat(ReportFormat.parse("odt")).isEmpty();
        assertThatThrownBy(() -> new ReportTarget(ReportScope.GROUP, null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ReportTarget(ReportScope.COLLEGE, GROUP))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void aDefinitionRefusesInconsistentChannelsAndFormats() {
        List<ReportFormat> formats = List.of(ReportFormat.DOCX, ReportFormat.PDF);
        assertThatThrownBy(() -> new ReportDefinition(ReportKind.of("x-list"), "Т", "О", ReportScope.GROUP, formats,
                List.of(), Set.of(ReportChannel.STUDENT), false, ReportFormat.DOCX))
                .as("students get only documents about themselves").isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ReportDefinition(ReportKind.of("x-list"), "Т", "О", ReportScope.GROUP, formats,
                List.of(), Set.of(ReportChannel.ADMIN), false, ReportFormat.XLSX))
                .as("the PDF source must be offered").isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ReportDefinition(ReportKind.of("x-list"), "Т", "О", ReportScope.GROUP, formats,
                List.of(SPECS.get(0), SPECS.get(0)), Set.of(ReportChannel.ADMIN), false, ReportFormat.DOCX))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ReportContext(ReportChannel.ADMIN, GROUP, "admin", GROUP, LocalDate.of(2026, 11, 20)))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
