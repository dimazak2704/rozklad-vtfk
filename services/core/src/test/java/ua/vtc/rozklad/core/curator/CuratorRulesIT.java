package ua.vtc.rozklad.core.curator;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * {@code /api/admin/curator/rules}: the DEC-20 defaults, a versioned PUT (409 when stale), validation of the
 * thresholds and risk parameters, and {@link CuratorQueries#ruleSet()} reading the change.
 */
@CoreIntegrationTest
class CuratorRulesIT {

    private static final String PATH = "/api/admin/curator/rules";

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private CuratorQueries queries;

    private MockMvc mvc;

    @BeforeEach
    void mockMvc() {
        mvc = ApiTestSupport.mockMvc(context);
    }

    @AfterEach
    void reset() {
        jdbc.update("""
                UPDATE curator_rule_set SET absence_warn_hours = 20, absence_critical_hours = 40,
                       threshold_scope = 'SEMESTER', risk_twos_min = 2, risk_not_certified_min = 1,
                       risk_average_below = 3.00, risk_absence_level = 'WARN', risk_debts_min = 1, updated_by = NULL,
                       version = 0""");
    }

    @Test
    void theDefaultsAreDec20() throws Exception {
        mvc.perform(get(PATH).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(0))
                .andExpect(jsonPath("$.absenceWarnHours").value(20))
                .andExpect(jsonPath("$.absenceCriticalHours").value(40))
                .andExpect(jsonPath("$.thresholdScope").value("SEMESTER"))
                .andExpect(jsonPath("$.risk.twosMin").value(2))
                .andExpect(jsonPath("$.risk.notCertifiedMin").value(1))
                .andExpect(jsonPath("$.risk.averageBelow").value(3.0))
                .andExpect(jsonPath("$.risk.absenceLevel").value("WARN"))
                .andExpect(jsonPath("$.risk.debtsMin").value(1));
    }

    @Test
    void aPutWithTheCurrentVersionChangesTheRulesAndAStaleOneIs409() throws Exception {
        update(0, 16, 32, "MONTH", "2.5")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.absenceWarnHours").value(16))
                .andExpect(jsonPath("$.thresholdScope").value("MONTH"))
                .andExpect(jsonPath("$.risk.averageBelow").value(2.5))
                .andExpect(jsonPath("$.updatedBy").value("admin"));
        assertThat(queries.ruleSet().absenceCriticalHours()).isEqualTo(32);
        assertThat(queries.ruleSet().risk().averageBelow()).isEqualByComparingTo(new BigDecimal("2.50"));

        update(0, 10, 30, "SEMESTER", "3")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CURATOR_RULES_CHANGED"));
        // the same values again: nothing to write, the version stays
        update(1, 16, 32, "MONTH", "2.50")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1));
    }

    @Test
    void invalidRulesAre400() throws Exception {
        update(0, 40, 40, "SEMESTER", "3")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("absenceCriticalHours"));
        update(0, 0, 40, "SEMESTER", "3")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("absenceWarnHours"));
        update(0, 20, 40, "SEMESTER", "5.5")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("risk.averageBelow"));
        update(0, 20, 40, "WEEK", "3")
                .andExpect(status().isBadRequest());
        mvc.perform(put(PATH).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON).content("""
                        {"version": 0, "absenceWarnHours": 20, "absenceCriticalHours": 40, "thresholdScope": "SEMESTER",
                         "risk": {"twosMin": 2, "notCertifiedMin": 1, "averageBelow": 3, "absenceLevel": "NONE",
                                  "debtsMin": 1}}"""))
                .andExpect(status().isBadRequest());
        assertThat(queries.ruleSet().version()).isZero();
    }

    private ResultActions update(long version, int warn, int critical, String scope, String averageBelow)
            throws Exception {
        return mvc.perform(put(PATH).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON).content("""
                {"version": %d, "absenceWarnHours": %d, "absenceCriticalHours": %d, "thresholdScope": "%s",
                 "risk": {"twosMin": 2, "notCertifiedMin": 1, "averageBelow": %s, "absenceLevel": "WARN",
                          "debtsMin": 1}}""".formatted(version, warn, critical, scope, averageBelow)));
    }
}
