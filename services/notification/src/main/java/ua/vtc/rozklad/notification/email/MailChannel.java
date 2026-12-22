package ua.vtc.rozklad.notification.email;

import jakarta.mail.internet.AddressException;
import jakarta.mail.internet.InternetAddress;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.config.MailChannelProperties;
import ua.vtc.rozklad.notification.config.MailSafetyGuard;
import ua.vtc.rozklad.notification.config.MailSafetyGuard.Mode;
import ua.vtc.rozklad.notification.config.MailSafetyGuard.Verdict;
import ua.vtc.rozklad.notification.config.ServiceUrlsProperties;
import ua.vtc.rozklad.notification.config.StandClock;

/**
 * Whether the e-mail channel is on, decided once at startup ({@link MailSafetyGuard}), plus the sender
 * addresses and the last SMTP problem for {@code GET /api/notify/email/status}. {@code MAIL_FROM} and
 * {@code MAIL_REPLY_TO} are checked here: a configured channel with an unusable sender stops the start.
 * While a configuration problem stands, or the server cannot be reached, it also lets only one letter at a time try
 * the server ({@link #awaitConfigFix}), so a wrong password costs one failed login per retry interval, not one per
 * letter, and an outage one connection.
 */
@Component
public class MailChannel {

    private static final Logger log = LoggerFactory.getLogger(MailChannel.class);
    /**
     * A passing failure (timeout, 4xx) older than this, or followed by a success, is no longer reported as the
     * channel's problem. A configuration problem (refused login or sender) or a server out of reach stays until the
     * next success: the letters behind it retry only every {@code backoffMax}, so a window would hide it while they
     * pile up.
     */
    private static final Duration PROBLEM_WINDOW = Duration.ofMinutes(15);

    private final MailChannelProperties properties;
    private final Verdict verdict;
    private final InternetAddress from;
    private final InternetAddress replyTo;
    private final String messageIdDomain;
    private final Clock clock;
    private final AtomicReference<Problem> lastProblem = new AtomicReference<>();
    /** consecutive configuration and connection failures since the last success */
    private final AtomicInteger channelFailures = new AtomicInteger();
    /** while such a problem stands: when the next letter may try the server; null = no problem */
    private final AtomicReference<Instant> probeAt = new AtomicReference<>();

    public MailChannel(MailChannelProperties properties, ServiceUrlsProperties urls, Clock clock) {
        this.properties = properties;
        this.clock = StandClock.real(clock);
        this.verdict = MailSafetyGuard.check(properties, urls.publicWebUrl());
        if (verdict.enabled()) {
            this.from = sender(properties.from(), "MAIL_FROM", true);
            this.replyTo = sender(properties.replyTo(), "MAIL_REPLY_TO", false);
            this.messageIdDomain = properties.messageIdDomain() != null && !properties.messageIdDomain().isBlank()
                    ? properties.messageIdDomain().strip()
                    : MailAddresses.domain(from.getAddress());
        } else {
            this.from = null;
            this.replyTo = null;
            this.messageIdDomain = "rozklad.local";
        }
        if (properties.configured() && !verdict.enabled()) {
            log.error("E-mail channel is OFF: {}", verdict.problem());
        } else if (verdict.problem() != null) {
            log.warn("E-mail channel: {}", verdict.problem());
        }
        log.info("E-mail channel: {}{}", verdict.mode(),
                verdict.enabled() ? " (" + properties.host() + ":" + properties.port() + ")" : "");
    }

    public boolean enabled() {
        return verdict.enabled();
    }

    public Mode mode() {
        return verdict.mode();
    }

    public MailChannelProperties properties() {
        return properties;
    }

    /** {@code From}; null while the channel is off. */
    public InternetAddress from() {
        return from;
    }

    /** {@code Reply-To}; null when not configured. */
    public InternetAddress replyTo() {
        return replyTo;
    }

    public String messageIdDomain() {
        return messageIdDomain;
    }

    /** Why the channel is off or not healthy (Ukrainian), or null. */
    public String problem() {
        if (verdict.problem() != null) {
            return verdict.problem();
        }
        Problem problem = lastProblem.get();
        if (problem == null
                || problem.kind() == ProblemKind.PASSING
                && problem.at().isBefore(clock.instant().minus(PROBLEM_WINDOW))) {
            return null;
        }
        return problem.text();
    }

    /**
     * A passing failure does not replace a configuration problem: only a success proves that one fixed.
     *
     * @return consecutive failures of the channel since the last success, this one included; 0 for a passing one
     */
    int recordFailure(String text, boolean configProblem) {
        remember(text, configProblem ? ProblemKind.CONFIG : ProblemKind.PASSING);
        return configProblem ? channelFailures.incrementAndGet() : 0;
    }

    /**
     * The server cannot be reached: like a configuration problem it concerns every letter, but it does not hide one.
     *
     * @return consecutive failures of the channel since the last success, this one included
     */
    int recordConnectionFailure(String text) {
        remember(text, ProblemKind.CONNECTION);
        return channelFailures.incrementAndGet();
    }

    private void remember(String text, ProblemKind kind) {
        Problem next = new Problem(text, clock.instant(), kind);
        lastProblem.updateAndGet(current -> kind == ProblemKind.CONFIG || current == null
                || current.kind() != ProblemKind.CONFIG ? next : current);
    }

    /** After a configuration or connection failure: no letter tries the server before {@code at}. */
    void holdUntil(Instant at) {
        probeAt.set(at);
    }

    /**
     * Whether a letter may try the server now. While the channel itself is fine it always may. With a configuration
     * problem, or a server out of reach, the first letter due after the hold becomes the probe: it holds the others
     * for {@code probeTime} (until its outcome is recorded), and they wait without an SMTP login or a spent attempt.
     *
     * @return empty = go ahead; otherwise when to look again
     */
    Optional<Instant> awaitConfigFix(Duration probeTime) {
        Instant now = clock.instant();
        while (true) {
            Instant at = probeAt.get();
            if (at == null) {
                return Optional.empty();
            }
            if (now.isBefore(at)) {
                return Optional.of(at);
            }
            if (probeAt.compareAndSet(at, now.plus(probeTime))) {
                return Optional.empty();
            }
        }
    }

    void recordSuccess() {
        lastProblem.set(null);
        channelFailures.set(0);
        probeAt.set(null);
    }

    private static InternetAddress sender(String value, String variable, boolean required) {
        if (value == null || value.isBlank()) {
            if (required) {
                throw new IllegalStateException(variable + " is required when MAIL_HOST is set, e.g. "
                        + "\"Розклад ВТФК <rozklad@vtc.vn.ua>\"");
            }
            return null;
        }
        try {
            InternetAddress[] parsed = InternetAddress.parse(value.strip(), true);
            if (parsed.length != 1 || MailAddresses.normalize(parsed[0].getAddress()).isEmpty()) {
                throw new IllegalStateException(variable + " must be exactly one address, e.g. "
                        + "\"Розклад ВТФК <rozklad@vtc.vn.ua>\"");
            }
            InternetAddress address = parsed[0];
            if (address.getPersonal() != null) {
                address.setPersonal(MailHeaders.clean(address.getPersonal(), 80), "UTF-8");
            }
            return address;
        } catch (AddressException | java.io.UnsupportedEncodingException e) {
            throw new IllegalStateException(variable + " is not a valid address: " + e.getMessage(), e);
        }
    }

    private enum ProblemKind {
        PASSING, CONNECTION, CONFIG
    }

    private record Problem(String text, Instant at, ProblemKind kind) {
    }
}
