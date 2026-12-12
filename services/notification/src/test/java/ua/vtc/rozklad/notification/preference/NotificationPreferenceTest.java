package ua.vtc.rozklad.notification.preference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.time.LocalTime;
import java.util.Arrays;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.notification.config.Roles;
import ua.vtc.rozklad.notification.email.EmailKind;
import ua.vtc.rozklad.notification.preference.NotificationPreference.Change;
import ua.vtc.rozklad.notification.preference.NotificationPreference.KindChange;

/** The catalogue of kinds and how one account's settings store only deviations from it. */
class NotificationPreferenceTest {

    private static final Instant NOW = Instant.parse("2026-11-20T10:00:00Z");

    @Test
    void everyEmailKindIsANotificationKindWithTheSameNameAndEmailDefaults() {
        for (EmailKind email : EmailKind.values()) {
            NotificationKind kind = NotificationKind.of(email);
            assertThat(kind.emailKind()).contains(email);
            assertThat(kind.rule(Channel.EMAIL)).isEqualTo(ChannelRule.of(email.defaultOn(), email.switchable()));
            assertThat(kind.personal()).as(kind.name()).isFalse();
            assertThat(kind.urgent()).as(kind.name()).isTrue();
            assertThat(kind.listed()).isEqualTo(email.listed());
        }
    }

    /** Without the bot letters are the only push channel: the coursework defaults of {@code EmailKinds}. */
    @Test
    void withoutTheBotTheEmailDefaultsAndListedKindsFollowEmailKinds() {
        assertThat(NotificationKind.ORDER_TEACHER.rule(Channel.EMAIL, false).defaultOn()).isTrue();
        assertThat(NotificationKind.ORDER_TEACHER.rule(Channel.EMAIL, true).defaultOn()).isFalse();
        assertThat(NotificationKind.ABSENCE_CANCELLED.rule(Channel.EMAIL, false).defaultOn()).isTrue();
        assertThat(NotificationKind.TEACHER_NO_EMAIL.listed(false)).isTrue();
        assertThat(NotificationKind.TEACHER_NO_EMAIL.listed(true)).isFalse();
        assertThat(NotificationKind.TEACHER_UNREACHABLE.listed(false)).isFalse();
        assertThat(NotificationKind.SECURITY_TELEGRAM_RELINKED.listed(false)).isFalse();
        assertThat(NotificationKind.STUDENT_GRADES_DIGEST.listed(false)).isTrue();

        NotificationPreference mailOnly = NotificationPreference.defaults(UUID.randomUUID()).forTelegram(false);
        assertThat(mailOnly.allows(EmailKind.ORDER_TEACHER)).isTrue();
        // switched off without the bot: stored, since it deviates from that default
        mailOnly.apply(Change.emailOnly(true, Map.of(EmailKind.ORDER_TEACHER, false)), NOW);
        assertThat(mailOnly.getOverrides()).containsOnly(Map.entry("ORDER_TEACHER", Map.of("EMAIL", false)));
        assertThat(mailOnly.allows(EmailKind.ORDER_TEACHER)).isFalse();
        // back on is the default without the bot: the override goes away
        mailOnly.apply(Change.emailOnly(true, Map.of(EmailKind.ORDER_TEACHER, true)), NOW);
        assertThat(mailOnly.getOverrides()).isEmpty();
    }

    @Test
    void allDiplomaKindsArePreDeclaredWithThePersonalFlag() {
        Set<String> diploma = Arrays.stream(NotificationKind.values())
                .filter(kind -> kind.emailKind().isEmpty())
                .map(Enum::name)
                .collect(Collectors.toSet());
        assertThat(diploma).containsExactlyInAnyOrder("STUDENT_GRADES_DIGEST", "STUDENT_SUBSTITUTION",
                "STUDENT_CONTROL_PERIOD", "STUDENT_DEBT", "STUDENT_RATING_PUBLISHED", "STUDENT_WEEKLY",
                "CLAIM_SUBMITTED", "CLAIM_DECIDED", "JOURNAL_REMINDER", "CURATOR_DAILY", "CURATOR_THRESHOLD",
                "CURATOR_DEBTS", "DOCUMENT_READY");
        assertThat(Arrays.stream(NotificationKind.values()).filter(NotificationKind::personal).map(Enum::name))
                .containsExactlyInAnyOrder("STUDENT_GRADES_DIGEST", "STUDENT_SUBSTITUTION", "STUDENT_CONTROL_PERIOD",
                        "STUDENT_DEBT", "STUDENT_RATING_PUBLISHED", "STUDENT_WEEKLY", "CLAIM_SUBMITTED",
                        "CLAIM_DECIDED", "CURATOR_DAILY", "CURATOR_THRESHOLD", "CURATOR_DEBTS");
        for (String name : diploma) {
            NotificationKind kind = NotificationKind.valueOf(name);
            assertThat(kind.urgent()).isFalse();
            assertThat(kind.rule(Channel.INAPP).used()).as(name).isTrue();
            assertThat(kind.rule(Channel.EMAIL)).as(name).isEqualTo(ChannelRule.NONE);
            assertThat(kind.digestModes()).isNotEmpty().doesNotHaveDuplicates();
            assertThat(kind.label()).isNotBlank();
        }
    }

    @Test
    void audiencesFollowTheTokenRoles() {
        assertThat(NotificationAudience.forRoles(List.of(Roles.TEACHER))).containsExactlyInAnyOrder(
                NotificationAudience.TEACHER, NotificationAudience.CURATOR, NotificationAudience.ANYONE);
        assertThat(NotificationAudience.forRoles(List.of(Roles.STUDENT))).containsExactlyInAnyOrder(
                NotificationAudience.STUDENT, NotificationAudience.ANYONE);
        assertThat(NotificationAudience.forRoles(List.of(Roles.ADMIN, Roles.TEACHER))).isEqualTo(EnumSet.of(
                NotificationAudience.TEACHER, NotificationAudience.CURATOR, NotificationAudience.ADMIN,
                NotificationAudience.ANYONE));
        assertThat(NotificationAudience.forRoles(List.of(Roles.SERVICE))).isEmpty();
    }

    @Test
    void storesOnlyDeviationsAndTheEmailMasterSwitchWins() {
        NotificationPreference preference = NotificationPreference.defaults(UUID.randomUUID());
        assertThat(preference.allows(EmailKind.SUBSTITUTION_NOTICE)).isTrue();
        assertThat(preference.allows(EmailKind.ABSENCE_REPORTED)).isFalse();

        preference.apply(Change.emailOnly(true, Map.of(EmailKind.SUBSTITUTION_NOTICE, false,
                EmailKind.ABSENCE_REPORTED, true, EmailKind.GENERATION_FINISHED, true)), NOW);
        assertThat(preference.getOverrides()).containsOnly(
                Map.entry("SUBSTITUTION_NOTICE", Map.of("EMAIL", false)),
                Map.entry("ABSENCE_REPORTED", Map.of("EMAIL", true)));
        assertThat(preference.allows(EmailKind.SUBSTITUTION_NOTICE)).isFalse();
        assertThat(preference.allows(EmailKind.ABSENCE_REPORTED)).isTrue();

        // back to the default removes the override
        preference.apply(Change.emailOnly(true, Map.of(EmailKind.SUBSTITUTION_NOTICE, true)), NOW);
        assertThat(preference.getOverrides()).containsOnlyKeys("ABSENCE_REPORTED");

        preference.apply(Change.emailOnly(false, Map.of()), NOW);
        assertThat(preference.allows(EmailKind.GENERATION_FINISHED)).isFalse();
        assertThat(preference.allows(EmailKind.ABSENCE_REPORTED)).isFalse();
        assertThat(preference.chosen(EmailKind.ABSENCE_REPORTED)).isTrue();
        // a security notice cannot be switched off
        assertThat(preference.allows(EmailKind.SECURITY_TELEGRAM_RELINKED)).isTrue();
    }

    @Test
    void channelsAndTheModeOfOneKindAreStoredTogether() {
        NotificationPreference preference = NotificationPreference.defaults(UUID.randomUUID());
        preference.apply(new Change(null, null, null, Map.of(NotificationKind.STUDENT_GRADES_DIGEST,
                new KindChange(Map.of(Channel.TELEGRAM, false), DigestMode.DAILY))), NOW);
        assertThat(preference.getOverrides()).containsOnly(Map.entry("STUDENT_GRADES_DIGEST",
                Map.of("TELEGRAM", false, "mode", "DAILY")));

        // the default mode and the default channel value leave nothing behind
        preference.apply(new Change(null, null, null, Map.of(NotificationKind.STUDENT_GRADES_DIGEST,
                new KindChange(Map.of(Channel.TELEGRAM, true), DigestMode.IMMEDIATE))), NOW);
        assertThat(preference.getOverrides()).isEmpty();
    }

    @Test
    void refusesFixedChannelsUnsupportedModesAndEmptyQuietHours() {
        NotificationPreference preference = NotificationPreference.defaults(UUID.randomUUID());
        assertThatThrownBy(() -> preference.apply(new Change(null, null, null, Map.of(
                NotificationKind.DOCUMENT_READY, new KindChange(Map.of(Channel.INAPP, false), null))), NOW))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> preference.apply(new Change(null, null, null, Map.of(
                NotificationKind.STUDENT_DEBT, new KindChange(Map.of(), DigestMode.WEEKLY))), NOW))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new QuietHours(true, LocalTime.of(22, 0), LocalTime.of(22, 0)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(preference.getOverrides()).isEmpty();
    }

    @Test
    void quietHoursAcrossMidnightAndWithin() {
        QuietHours night = QuietHours.DEFAULT;
        assertThat(night.contains(LocalTime.of(22, 0))).isTrue();
        assertThat(night.contains(LocalTime.of(3, 0))).isTrue();
        assertThat(night.contains(LocalTime.of(7, 30))).isFalse();
        assertThat(night.contains(LocalTime.of(12, 0))).isFalse();
        // 01:00 Kyiv on 21.11 → ends the same morning at 07:30 Kyiv
        assertThat(night.endAfter(Instant.parse("2026-11-20T23:00:00Z")))
                .contains(Instant.parse("2026-11-21T05:30:00Z"));
        assertThat(night.endAfter(NOW)).isEmpty();

        QuietHours day = new QuietHours(true, LocalTime.of(9, 0), LocalTime.of(17, 0));
        assertThat(day.contains(LocalTime.of(8, 59))).isFalse();
        assertThat(day.contains(LocalTime.of(16, 59))).isTrue();
        assertThat(new QuietHours(false, LocalTime.of(9, 0), LocalTime.of(17, 0)).contains(LocalTime.NOON)).isFalse();
    }
}
