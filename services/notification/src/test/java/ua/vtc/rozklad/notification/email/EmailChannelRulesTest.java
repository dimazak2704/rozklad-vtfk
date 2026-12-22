package ua.vtc.rozklad.notification.email;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.notification.config.MailChannelProperties;
import ua.vtc.rozklad.notification.config.MailSafetyGuard;
import ua.vtc.rozklad.notification.config.MailSafetyGuard.Mode;
import ua.vtc.rozklad.notification.email.EmailRetryPolicy.Decision;
import ua.vtc.rozklad.notification.support.MailTestProperties;
import ua.vtc.rozklad.notification.support.MutableClock;

/** Kinds and their defaults, preferences, the retry policy and the development-stand guard. */
class EmailChannelRulesTest {

    private static final Instant NOW = Instant.parse("2026-11-16T08:00:00Z");
    private static final EmailKinds BOT = EmailKinds.withTelegram(true);
    private static final EmailKinds MAIL_ONLY = EmailKinds.withTelegram(false);

    @Test
    void defaultsFollowTheDesign() {
        assertThat(Arrays.stream(EmailKind.values()).filter(kind -> !kind.defaultOn()))
                .containsExactlyInAnyOrder(EmailKind.ORDER_TEACHER, EmailKind.ABSENCE_REPORTED,
                        EmailKind.ABSENCE_CANCELLED, EmailKind.TEACHER_UNREACHABLE);
        assertThat(Arrays.stream(EmailKind.values()).filter(kind -> !kind.switchable()))
                .containsExactlyInAnyOrder(EmailKind.SECURITY_TELEGRAM_RELINKED, EmailKind.TEST);
        assertThat(EmailKind.listedFor(EmailAudience.ADMIN)).containsExactly(EmailKind.GENERATION_FINISHED,
                EmailKind.SUBSTITUTION_DECLINED, EmailKind.SUBSTITUTION_OBJECTION, EmailKind.REQUEST_OVERDUE,
                EmailKind.ABSENCE_REPORTED, EmailKind.ABSENCE_CANCELLED, EmailKind.TEACHER_UNREACHABLE,
                EmailKind.TEACHER_NO_EMAIL);
        assertThat(BOT.listedFor(EmailAudience.ADMIN)).containsExactly(EmailKind.GENERATION_FINISHED,
                EmailKind.SUBSTITUTION_DECLINED, EmailKind.SUBSTITUTION_OBJECTION, EmailKind.REQUEST_OVERDUE,
                EmailKind.ABSENCE_REPORTED, EmailKind.ABSENCE_CANCELLED, EmailKind.TEACHER_UNREACHABLE);
        assertThat(EmailKind.TEST.listed()).isFalse();
        assertThat(EmailKind.SUBSTITUTION_NOTICE.followsChange()).isTrue();
        assertThat(EmailKind.GENERATION_FINISHED.followsChange()).isFalse();
    }

    @Test
    void withoutTheBotLettersAreThePushChannel() {
        // the Telegram warning and the security notice about a re-linked chat do not exist without the bot
        assertThat(MAIL_ONLY.listedFor(EmailAudience.ADMIN)).containsExactly(EmailKind.GENERATION_FINISHED,
                EmailKind.SUBSTITUTION_DECLINED, EmailKind.SUBSTITUTION_OBJECTION, EmailKind.REQUEST_OVERDUE,
                EmailKind.ABSENCE_REPORTED, EmailKind.ABSENCE_CANCELLED, EmailKind.TEACHER_NO_EMAIL);
        assertThat(MAIL_ONLY.listedFor(EmailAudience.TEACHER)).doesNotContain(EmailKind.SECURITY_TELEGRAM_RELINKED)
                .contains(EmailKind.ORDER_TEACHER);
        assertThat(BOT.listedFor(EmailAudience.TEACHER)).contains(EmailKind.SECURITY_TELEGRAM_RELINKED);
        // the teacher's order rows, absences and «no letter reaches him» are on by default
        assertThat(Arrays.stream(EmailKind.values())
                .filter(kind -> MAIL_ONLY.listed(kind) && !MAIL_ONLY.defaultOn(kind))).isEmpty();
        assertThat(BOT.defaultOn(EmailKind.ORDER_TEACHER)).isFalse();
        assertThat(BOT.defaultOn(EmailKind.ABSENCE_REPORTED)).isFalse();
        assertThat(BOT.defaultOn(EmailKind.ABSENCE_CANCELLED)).isFalse();
        assertThat(MAIL_ONLY.defaultOn(EmailKind.ABSENCE_CANCELLED)).isTrue();

        EmailPreference preference = EmailPreference.defaults(UUID.randomUUID());
        assertThat(preference.allows(EmailKind.ORDER_TEACHER, MAIL_ONLY)).isTrue();
        assertThat(preference.allows(EmailKind.ORDER_TEACHER, BOT)).isFalse();
        // switched off without the bot: stored, since it deviates from that default
        preference.update(true, Map.of(EmailKind.ORDER_TEACHER, false), MAIL_ONLY, NOW);
        assertThat(preference.getOverrides()).containsOnly(Map.entry("ORDER_TEACHER", false));
        assertThat(preference.allows(EmailKind.ORDER_TEACHER, MAIL_ONLY)).isFalse();
    }

    @Test
    void preferencesStoreOnlyDeviationsAndTheMasterSwitchWins() {
        EmailPreference preference = EmailPreference.defaults(UUID.randomUUID());
        assertThat(preference.allows(EmailKind.SUBSTITUTION_NOTICE, BOT)).isTrue();
        assertThat(preference.allows(EmailKind.ABSENCE_REPORTED, BOT)).isFalse();

        preference.update(true, Map.of(EmailKind.SUBSTITUTION_NOTICE, false, EmailKind.ABSENCE_REPORTED, true,
                EmailKind.GENERATION_FINISHED, true), BOT, NOW);
        assertThat(preference.getOverrides()).containsOnly(Map.entry("SUBSTITUTION_NOTICE", false),
                Map.entry("ABSENCE_REPORTED", true));
        assertThat(preference.allows(EmailKind.SUBSTITUTION_NOTICE, BOT)).isFalse();
        assertThat(preference.allows(EmailKind.ABSENCE_REPORTED, BOT)).isTrue();

        // back to the default removes the override
        preference.update(true, Map.of(EmailKind.SUBSTITUTION_NOTICE, true), BOT, NOW);
        assertThat(preference.getOverrides()).containsOnlyKeys("ABSENCE_REPORTED");

        preference.update(false, Map.of(), BOT, NOW);
        assertThat(preference.allows(EmailKind.GENERATION_FINISHED, BOT)).isFalse();
        assertThat(preference.allows(EmailKind.ABSENCE_REPORTED, BOT)).isFalse();
        // a security notice cannot be switched off
        assertThat(preference.allows(EmailKind.SECURITY_TELEGRAM_RELINKED, BOT)).isTrue();
    }

    @Test
    void retriesWithBackoffAndGivesUpOnPermanentFailures() {
        EmailRetryPolicy policy = new EmailRetryPolicy(MailTestProperties.of("max-attempts", "4"));
        assertThat(policy.backoff(1)).isEqualTo(Duration.ofSeconds(30));
        assertThat(policy.backoff(2)).isEqualTo(Duration.ofMinutes(1));
        assertThat(policy.backoff(10)).isEqualTo(Duration.ofMinutes(30));

        MailTransportException timeout = MailTransportException.transientFailure("SMTP недоступний");
        assertThat(policy.onSendFailure(timeout, 1, 0, NOW)).isEqualTo(new Decision.Retry(NOW.plusSeconds(30)));
        assertThat(policy.onSendFailure(timeout, 4, 0, NOW)).isInstanceOf(Decision.Fail.class);
        MailTransportException unknownUser = new MailTransportException("Сервер відхилив адресата: 550 User unknown",
                true, false, 550, null);
        assertThat(policy.onSendFailure(unknownUser, 1, 0, NOW)).isInstanceOf(Decision.Fail.class);
        MailTransportException login = new MailTransportException("логін", false, true, 535, null);
        assertThat(policy.onSendFailure(login, 1, 1, NOW)).isInstanceOf(Decision.Retry.class);
    }

    @Test
    void aConfigurationProblemWaitsForTheFixInsteadOfFailing() {
        EmailRetryPolicy policy = new EmailRetryPolicy(MailTestProperties.of()); // 6 attempts, at most 30 min apart
        MailTransportException timeout = MailTransportException.transientFailure("SMTP недоступний");
        MailTransportException login = new MailTransportException("логін", false, true, 535, null);
        MailTransportException sender = new MailTransportException("MAIL_FROM", false, true, 553, null);

        assertThat(policy.onSendFailure(timeout, 6, 0, NOW)).isInstanceOf(Decision.Fail.class);
        // waiting for the fix spends no attempt; the delay follows the channel's consecutive config failures
        assertThat(policy.onSendFailure(login, 1, 1, NOW)).isEqualTo(new Decision.Retry(NOW.plusSeconds(30), false));
        assertThat(policy.onSendFailure(login, 1, 6, NOW))
                .isEqualTo(new Decision.Retry(NOW.plus(Duration.ofMinutes(16)), false));
        assertThat(policy.onSendFailure(login, 1, 7, NOW))
                .isEqualTo(new Decision.Retry(NOW.plus(Duration.ofMinutes(30)), false));
        assertThat(policy.onSendFailure(sender, 40, 40, NOW))
                .isEqualTo(new Decision.Retry(NOW.plus(Duration.ofMinutes(30)), false));
        // a refused recipient still fails at once
        assertThat(policy.onSendFailure(new MailTransportException("550", true, false, 550, null), 1, 0, NOW))
                .isInstanceOf(Decision.Fail.class);
    }

    @Test
    void whileTheConfigurationIsWrongOneLetterAtATimeTriesTheServer() {
        MutableClock time = new MutableClock();
        MailChannel channel = new MailChannel(MailTestProperties.of("host", "mailpit", "from", "rozklad@vtc.vn.ua"),
                MailTestProperties.urls("http://localhost:8088"), time);
        Duration probeTime = Duration.ofMinutes(2);
        assertThat(channel.awaitConfigFix(probeTime)).isEmpty();
        assertThat(channel.recordFailure("SMTP недоступний: timeout", false)).isZero();
        assertThat(channel.awaitConfigFix(probeTime)).as("a passing failure holds nobody").isEmpty();

        assertThat(channel.recordFailure("логін", true)).isEqualTo(1);
        assertThat(channel.recordFailure("логін", true)).isEqualTo(2);
        Instant hold = time.instant().plus(Duration.ofMinutes(1));
        channel.holdUntil(hold);
        assertThat(channel.awaitConfigFix(probeTime)).contains(hold);

        // after the hold the first letter is the probe and holds the others until its outcome
        time.set(hold);
        assertThat(channel.awaitConfigFix(probeTime)).isEmpty();
        assertThat(channel.awaitConfigFix(probeTime)).contains(hold.plus(probeTime));

        // the fix works: everybody goes again and the count starts over
        channel.recordSuccess();
        assertThat(channel.awaitConfigFix(probeTime)).isEmpty();
        assertThat(channel.awaitConfigFix(probeTime)).isEmpty();
        assertThat(channel.recordFailure("логін", true)).isEqualTo(1);
    }

    /** An outage concerns every letter like a wrong password does, but it never hides one. */
    @Test
    void whileTheServerIsOutOfReachTheLettersWaitWithoutSpendingAttempts() {
        MutableClock time = new MutableClock();
        MailChannel channel = new MailChannel(MailTestProperties.of("host", "mailpit", "from", "rozklad@vtc.vn.ua"),
                MailTestProperties.urls("http://localhost:8088"), time);
        assertThat(channel.recordConnectionFailure("SMTP-сервер недоступний")).isEqualTo(1);
        assertThat(channel.recordConnectionFailure("SMTP-сервер недоступний")).isEqualTo(2);
        time.advance(Duration.ofHours(3));
        assertThat(channel.problem()).as("the letters still pile up").isEqualTo("SMTP-сервер недоступний");

        assertThat(channel.recordFailure("логін", true)).isEqualTo(3);
        channel.recordConnectionFailure("SMTP-сервер недоступний");
        assertThat(channel.problem()).isEqualTo("логін");
        channel.recordSuccess();
        assertThat(channel.problem()).isNull();

        EmailRetryPolicy policy = new EmailRetryPolicy(MailTestProperties.of());
        MailTransportException down = MailTransportException.connectionFailure("SMTP-сервер недоступний", null, null);
        assertThat(policy.onSendFailure(down, 6, 1, NOW))
                .isEqualTo(new Decision.Retry(NOW.plus(Duration.ofSeconds(30)), false));
        assertThat(policy.onSendFailure(down, 40, 20, NOW))
                .isEqualTo(new Decision.Retry(NOW.plus(Duration.ofMinutes(30)), false));
        // core out of reach: until the intent is older than the max age (12 h)
        assertThat(policy.onRecipientsUnavailable(NOW.minus(Duration.ofHours(11)), 30, NOW))
                .isEqualTo(new Decision.Retry(NOW.plus(Duration.ofMinutes(30))));
        assertThat(policy.onRecipientsUnavailable(NOW.minus(Duration.ofHours(13)), 30, NOW))
                .isInstanceOf(Decision.Fail.class);
    }

    @Test
    void theDispatcherSeesAConfigurationProblemUntilTheNextSuccess() {
        MutableClock time = new MutableClock();
        MailChannel channel = new MailChannel(MailTestProperties.of("host", "mailpit", "from", "rozklad@vtc.vn.ua"),
                MailTestProperties.urls("http://localhost:8088"), time);
        assertThat(channel.problem()).isNull();

        // a passing failure is reported for 15 minutes
        channel.recordFailure("SMTP недоступний: timeout", false);
        time.advance(Duration.ofMinutes(14));
        assertThat(channel.problem()).isEqualTo("SMTP недоступний: timeout");
        time.advance(Duration.ofMinutes(2));
        assertThat(channel.problem()).isNull();

        // a wrong password stays while letters retry every 30 minutes; a timeout in between does not hide it
        channel.recordFailure("SMTP-сервер не прийняв логін або пароль", true);
        time.advance(Duration.ofMinutes(20));
        channel.recordFailure("SMTP недоступний: timeout", false);
        time.advance(Duration.ofHours(3));
        assertThat(channel.problem()).isEqualTo("SMTP-сервер не прийняв логін або пароль");

        channel.recordSuccess();
        assertThat(channel.problem()).isNull();
    }

    @Test
    void developmentStandSendsOnlyToALocalCatcher() {
        MailChannelProperties mailpit = MailTestProperties.of("host", "mailpit");
        MailChannelProperties gmail = MailTestProperties.of("host", "smtp.gmail.com");
        MailChannelProperties gmailOnPurpose = MailTestProperties.of("host", "smtp.gmail.com", "allow-real-smtp", "true",
                "recipient-allowlist", "owner@gmail.com");
        MailChannelProperties gmailToAnyone = MailTestProperties.of("host", "smtp.gmail.com", "allow-real-smtp", "true");

        assertThat(MailSafetyGuard.check(MailTestProperties.of(), uri("http://localhost:8088")).mode())
                .isEqualTo(Mode.OFF);
        assertThat(MailSafetyGuard.check(mailpit, uri("http://localhost:8088")).mode()).isEqualTo(Mode.DEV_CATCHER);
        MailSafetyGuard.Verdict refused = MailSafetyGuard.check(gmail, uri("http://localhost:8088"));
        assertThat(refused.mode()).isEqualTo(Mode.OFF);
        assertThat(refused.problem()).contains("MAIL_ALLOW_REAL_SMTP");
        assertThat(MailSafetyGuard.check(gmailOnPurpose, uri("http://localhost:8088")).mode()).isEqualTo(Mode.SMTP);
        MailSafetyGuard.Verdict toAnyone = MailSafetyGuard.check(gmailToAnyone, uri("http://localhost:8088"));
        assertThat(toAnyone.mode()).isEqualTo(Mode.OFF);
        assertThat(toAnyone.problem()).contains("MAIL_RECIPIENT_ALLOWLIST");
        assertThat(MailSafetyGuard.check(gmail, uri("https://rozklad.vtc.vn.ua")).mode()).isEqualTo(Mode.SMTP);
        MailSafetyGuard.Verdict catcherInProduction = MailSafetyGuard.check(mailpit, uri("https://rozklad.vtc.vn.ua"));
        assertThat(catcherInProduction.mode()).isEqualTo(Mode.DEV_CATCHER);
        assertThat(catcherInProduction.problem()).contains("перехоплювач");
    }

    @Test
    void anAllowlistLetsOnlyItsAddressesThrough() {
        MailChannelProperties open = MailTestProperties.of("host", "mailpit");
        assertThat(open.restrictsRecipients()).isFalse();
        assertThat(open.allowsRecipient("anyone@vtc.vn.ua")).isTrue();

        MailChannelProperties listed = MailTestProperties.of("host", "mailpit",
                "recipient-allowlist", " Owner@Gmail.com , owner+teacher@gmail.com,");
        assertThat(listed.restrictsRecipients()).isTrue();
        assertThat(listed.recipientAllowlist()).containsExactly("owner@gmail.com", "owner+teacher@gmail.com");
        assertThat(listed.allowsRecipient("owner@gmail.com")).isTrue();
        assertThat(listed.allowsRecipient(" OWNER+teacher@gmail.com")).isTrue();
        assertThat(listed.allowsRecipient("owner+other@gmail.com")).isFalse();
        assertThat(listed.allowsRecipient("teacher@vtc.vn.ua")).isFalse();
        assertThat(listed.allowsRecipient(null)).isFalse();
        assertThat(listed.toString()).doesNotContain("owner").contains("recipientAllowlist=2");
    }

    @Test
    void channelNeedsAUsableSender() {
        MailChannel channel = MailTestProperties.channel(MailTestProperties.of("host", "mailpit",
                "from", "Розклад ВТФК <rozklad@vtc.vn.ua>", "reply-to", "dispatcher@vtc.vn.ua"), "http://localhost:8088");
        assertThat(channel.enabled()).isTrue();
        assertThat(channel.from().getAddress()).isEqualTo("rozklad@vtc.vn.ua");
        assertThat(channel.from().getPersonal()).isEqualTo("Розклад ВТФК");
        assertThat(channel.replyTo().getAddress()).isEqualTo("dispatcher@vtc.vn.ua");
        assertThat(channel.messageIdDomain()).isEqualTo("vtc.vn.ua");

        assertThatThrownBy(() -> MailTestProperties.channel(MailTestProperties.of("host", "mailpit"),
                "http://localhost:8088")).hasMessageContaining("MAIL_FROM is required");
        assertThatThrownBy(() -> MailTestProperties.channel(MailTestProperties.of("host", "mailpit",
                "from", "a@b.ua, c@d.ua"), "http://localhost:8088")).hasMessageContaining("MAIL_FROM");
        // off: nothing is checked
        assertThat(MailTestProperties.channel(MailTestProperties.of(), "http://localhost:8088").enabled()).isFalse();
    }

    @Test
    void passwordNeverReachesToString() {
        assertThat(MailTestProperties.of("host", "smtp.gmail.com", "username", "rozklad@vtc.vn.ua",
                "password", "app-password-secret").toString())
                .doesNotContain("app-password-secret", "rozklad@vtc.vn.ua").contains("password=***");
    }

    private static java.net.URI uri(String value) {
        return java.net.URI.create(value);
    }
}
