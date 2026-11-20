package ua.vtc.rozklad.notification.preference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.not;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManagerFactory;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.ResultActions;
import ua.vtc.rozklad.notification.config.TokenRoles;
import ua.vtc.rozklad.notification.email.EmailKind;
import ua.vtc.rozklad.notification.email.EmailPreferences;
import ua.vtc.rozklad.notification.support.IntegrationTest;

/**
 * {@code GET/PUT /api/notify/preferences/me}: kinds by role, a one-statement read, optimistic locking with
 * {@code PREFERENCES_CHANGED}, validation, the shared state with the e-mail facade and the V101 backfill.
 */
class PreferencesIT extends IntegrationTest {

    private static final UUID TEACHER = UUID.fromString("11111111-1111-4111-8111-111111111111");
    private static final UUID STUDENT = UUID.fromString("55555555-5555-4555-8555-555555555555");
    private static final UUID ADMIN = UUID.fromString("33333333-3333-4333-8333-333333333333");

    @Autowired
    private EntityManagerFactory entityManagerFactory;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private EmailPreferences emailPreferences;
    @Autowired
    private NotificationPreferences preferences;

    @Test
    void aTeacherGetsTeacherAndCuratorKindsWithTheDefaults() throws Exception {
        mockMvc.perform(get("/api/notify/preferences/me").with(as(TEACHER, "TEACHER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(0))
                .andExpect(jsonPath("$.channels[*].channel").value(containsInAnyOrder("INAPP", "TELEGRAM", "EMAIL")))
                .andExpect(jsonPath("$.channels[?(@.channel == 'INAPP')].switchable").value(hasItem(false)))
                .andExpect(jsonPath("$.quietHours.enabled").value(true))
                .andExpect(jsonPath("$.quietHours.from").value("22:00"))
                .andExpect(jsonPath("$.quietHours.to").value("07:30"))
                .andExpect(jsonPath("$.kinds[*].kind").value(hasItem("JOURNAL_REMINDER")))
                .andExpect(jsonPath("$.kinds[*].kind").value(hasItem("CURATOR_DAILY")))
                .andExpect(jsonPath("$.kinds[*].kind").value(hasItem("SUBSTITUTION_NOTICE")))
                .andExpect(jsonPath("$.kinds[*].kind").value(hasItem("DOCUMENT_READY")))
                .andExpect(jsonPath("$.kinds[*].kind").value(not(hasItem("STUDENT_DEBT"))))
                .andExpect(jsonPath("$.kinds[*].kind").value(not(hasItem("GENERATION_FINISHED"))))
                .andExpect(jsonPath("$.kinds[*].kind").value(not(hasItem("TEST"))))
                .andExpect(jsonPath("$.kinds[?(@.kind == 'CURATOR_DAILY')].personal").value(hasItem(true)))
                .andExpect(jsonPath("$.kinds[?(@.kind == 'CURATOR_DAILY')].audience").value(hasItem("CURATOR")))
                .andExpect(jsonPath("$.kinds[?(@.kind == 'CURATOR_DEBTS')].digestModes[*]")
                        .value(containsInAnyOrder("DAILY", "WEEKLY")))
                .andExpect(jsonPath("$.kinds[?(@.kind == 'CURATOR_DEBTS')].channels[?(@.channel == 'TELEGRAM')]"
                        + ".enabled").value(hasItem(false)))
                .andExpect(jsonPath("$.kinds[?(@.kind == 'SECURITY_TELEGRAM_RELINKED')].channels[*].switchable")
                        .value(not(hasItem(true))));
    }

    @Test
    void aStudentGetsOnlyStudentKindsAndNoEmailChannel() throws Exception {
        mockMvc.perform(get("/api/notify/preferences/me").with(as(STUDENT, "STUDENT")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.channels[*].channel").value(containsInAnyOrder("INAPP", "TELEGRAM")))
                .andExpect(jsonPath("$.kinds[*].kind").value(containsInAnyOrder("STUDENT_GRADES_DIGEST",
                        "STUDENT_SUBSTITUTION", "STUDENT_CONTROL_PERIOD", "STUDENT_DEBT", "STUDENT_RATING_PUBLISHED",
                        "STUDENT_WEEKLY", "CLAIM_DECIDED", "DOCUMENT_READY")))
                .andExpect(jsonPath("$.kinds[?(@.kind == 'STUDENT_GRADES_DIGEST')].personal").value(hasItem(true)))
                .andExpect(jsonPath("$.kinds[?(@.kind == 'STUDENT_GRADES_DIGEST')].digestMode")
                        .value(hasItem("IMMEDIATE")));
    }

    @Test
    void readingTakesOneStatement() throws Exception {
        save(TEACHER, "TEACHER", "{\"version\":0,\"telegramEnabled\":false}").andExpect(status().isOk());
        Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        boolean enabled = statistics.isStatisticsEnabled();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        try {
            mockMvc.perform(get("/api/notify/preferences/me").with(as(TEACHER, "TEACHER")))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.channels[?(@.channel == 'TELEGRAM')].enabled").value(hasItem(false)));
            assertThat(statistics.getPrepareStatementCount()).isEqualTo(1);
        } finally {
            statistics.setStatisticsEnabled(enabled);
        }
        assertThat(core.mailRecipientCalls()).isZero();
    }

    @Test
    void savesOnlyTheCallersOwnSettingsAndRefusesAStaleVersion() throws Exception {
        save(TEACHER, "TEACHER", """
                {"version":0,"telegramEnabled":true,"quietHours":{"enabled":true,"from":"23:00","to":"06:45"},
                 "kinds":{"CURATOR_DEBTS":{"channels":{"TELEGRAM":true},"digestMode":"WEEKLY"},
                          "JOURNAL_REMINDER":{"channels":{"INAPP":false}}}}""")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.quietHours.from").value("23:00"))
                .andExpect(jsonPath("$.kinds[?(@.kind == 'CURATOR_DEBTS')].digestMode").value(hasItem("WEEKLY")))
                .andExpect(jsonPath("$.kinds[?(@.kind == 'CURATOR_DEBTS')].channels[?(@.channel == 'TELEGRAM')]"
                        + ".enabled").value(hasItem(true)))
                .andExpect(jsonPath("$.kinds[?(@.kind == 'JOURNAL_REMINDER')].channels[?(@.channel == 'INAPP')]"
                        + ".enabled").value(hasItem(false)));

        // a second tab that read the defaults must not overwrite the first save
        save(TEACHER, "TEACHER", "{\"version\":0,\"telegramEnabled\":false}")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value(NotificationSettings.CHANGED));
        save(TEACHER, "TEACHER", "{\"version\":1,\"kinds\":{\"CURATOR_DEBTS\":{\"digestMode\":\"DAILY\"}}}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2))
                // what the request did not mention keeps its state
                .andExpect(jsonPath("$.quietHours.to").value("06:45"))
                .andExpect(jsonPath("$.kinds[?(@.kind == 'CURATOR_DEBTS')].channels[?(@.channel == 'TELEGRAM')]"
                        + ".enabled").value(hasItem(true)));

        assertThat(preferences.of(TEACHER).getOverrides()).containsOnly(
                Map.entry("CURATOR_DEBTS", Map.of("TELEGRAM", true)),
                Map.entry("JOURNAL_REMINDER", Map.of("INAPP", false)));
        // the dispatcher's own settings are untouched
        mockMvc.perform(get("/api/notify/preferences/me").with(as(ADMIN, "ADMIN")))
                .andExpect(jsonPath("$.version").value(0));
    }

    @Test
    void rejectsUnknownForeignFixedAndMalformedValues() throws Exception {
        save(TEACHER, "TEACHER", "{\"kinds\":{}}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("version"));
        save(TEACHER, "TEACHER", "{\"version\":0,\"kinds\":{\"NOPE\":{\"channels\":{\"INAPP\":true}}}}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("kinds.NOPE"));
        save(TEACHER, "TEACHER", "{\"version\":0,\"kinds\":{\"STUDENT_DEBT\":{\"channels\":{\"INAPP\":false}}}}")
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value(NotificationSettings.KIND_NOT_ALLOWED));
        save(STUDENT, "STUDENT", "{\"version\":0,\"kinds\":{\"JOURNAL_REMINDER\":{\"channels\":{\"INAPP\":false}}}}")
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value(NotificationSettings.KIND_NOT_ALLOWED));
        save(TEACHER, "TEACHER", "{\"version\":0,\"kinds\":{\"TEST\":{\"channels\":{\"EMAIL\":false}}}}")
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value(NotificationSettings.KIND_NOT_ALLOWED));
        save(TEACHER, "TEACHER", "{\"version\":0,\"kinds\":{\"DOCUMENT_READY\":{\"channels\":{\"INAPP\":false}}}}")
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value(NotificationSettings.CHANNEL_NOT_SWITCHABLE));
        save(TEACHER, "TEACHER",
                "{\"version\":0,\"kinds\":{\"SECURITY_TELEGRAM_RELINKED\":{\"channels\":{\"EMAIL\":false}}}}")
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value(NotificationSettings.CHANNEL_NOT_SWITCHABLE));
        save(TEACHER, "TEACHER", "{\"version\":0,\"kinds\":{\"JOURNAL_REMINDER\":{\"channels\":{\"EMAIL\":true}}}}")
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value(NotificationSettings.CHANNEL_NOT_SWITCHABLE));
        save(TEACHER, "TEACHER", "{\"version\":0,\"kinds\":{\"JOURNAL_REMINDER\":{\"channels\":{\"SMS\":true}}}}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("kinds.JOURNAL_REMINDER.channels.SMS"));
        save(TEACHER, "TEACHER", "{\"version\":0,\"kinds\":{\"JOURNAL_REMINDER\":{\"digestMode\":\"WEEKLY\"}}}")
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value(NotificationSettings.DIGEST_MODE_NOT_SUPPORTED));
        save(TEACHER, "TEACHER", "{\"version\":0,\"kinds\":{\"JOURNAL_REMINDER\":{\"digestMode\":\"HOURLY\"}}}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("kinds.JOURNAL_REMINDER.digestMode"));
        save(TEACHER, "TEACHER",
                "{\"version\":0,\"quietHours\":{\"enabled\":true,\"from\":\"25:00\",\"to\":\"07:00\"}}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("quietHours.from"));
        save(TEACHER, "TEACHER",
                "{\"version\":0,\"quietHours\":{\"enabled\":true,\"from\":\"07:00\",\"to\":\"07:00\"}}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("quietHours.to"));
        // nothing above was saved
        assertThat(jdbc.queryForObject("SELECT count(*) FROM notification_preference", Integer.class)).isZero();
    }

    @Test
    void onlySignedInPeopleWithAHumanRoleReachIt() throws Exception {
        mockMvc.perform(get("/api/notify/preferences/me")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/notify/preferences/me").with(as(UUID.randomUUID(), "SERVICE_CORE")))
                .andExpect(status().isForbidden());
        // a student has no e-mail facade
        mockMvc.perform(get("/api/notify/email/me").with(as(STUDENT, "STUDENT"))).andExpect(status().isForbidden());
    }

    @Test
    void theEmailFacadeAndThePreferencesShareOneState() throws Exception {
        mockMvc.perform(put("/api/notify/email/me").with(as(TEACHER, "TEACHER"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"enabled\":false,\"kinds\":{\"ORDER_TEACHER\":true}}"))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/notify/preferences/me").with(as(TEACHER, "TEACHER")))
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.channels[?(@.channel == 'EMAIL')].enabled").value(hasItem(false)))
                .andExpect(jsonPath("$.kinds[?(@.kind == 'ORDER_TEACHER')].channels[?(@.channel == 'EMAIL')]"
                        + ".enabled").value(hasItem(true)));

        save(TEACHER, "TEACHER", "{\"version\":1,\"emailEnabled\":true}").andExpect(status().isOk());
        assertThat(emailPreferences.of(TEACHER).allows(EmailKind.ORDER_TEACHER)).isTrue();
        assertThat(emailPreferences.of(TEACHER).isEmailEnabled()).isTrue();
    }

    @Test
    void v101CopiesTheEmailSettings() throws Exception {
        UUID account = UUID.randomUUID();
        jdbc.update("INSERT INTO email_preference (account_id, enabled, overrides, updated_at, version) "
                + "VALUES (?, false, '{\"ORDER_TEACHER\": true, \"SUBSTITUTION_NOTICE\": false}'::jsonb, now(), 4)",
                account);

        jdbc.execute(backfillStatement());

        NotificationPreference copied = preferences.of(account);
        assertThat(copied.isEmailEnabled()).isFalse();
        assertThat(copied.isTelegramEnabled()).isTrue();
        assertThat(copied.getVersion()).isEqualTo(4);
        assertThat(copied.chosen(EmailKind.ORDER_TEACHER)).isTrue();
        assertThat(copied.chosen(EmailKind.SUBSTITUTION_NOTICE)).isFalse();
        assertThat(copied.quietHours()).isEqualTo(QuietHours.DEFAULT);
    }

    /** The INSERT … SELECT of V101 as written in the migration. */
    private static String backfillStatement() throws IOException {
        String migration = new ClassPathResource("db/migration/V101__notification_preference.sql")
                .getContentAsString(StandardCharsets.UTF_8);
        int start = migration.indexOf("INSERT INTO notification_preference");
        return migration.substring(start, migration.indexOf(';', start));
    }

    private ResultActions save(UUID account, String role, String body) throws Exception {
        return mockMvc.perform(put("/api/notify/preferences/me").with(as(account, role))
                .contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private static JwtRequestPostProcessor as(UUID account, String role) {
        return jwt().jwt(token -> token.subject(account.toString())
                        .tokenValue("token-" + account)
                        .claim("roles", List.of(role))
                        .claim("preferred_username", "user"))
                .authorities(TokenRoles::authorities);
    }
}
