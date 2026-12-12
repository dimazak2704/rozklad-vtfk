package ua.vtc.rozklad.notification.preference;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.PostLoad;
import jakarta.persistence.PostPersist;
import jakarta.persistence.Table;
import jakarta.persistence.Transient;
import jakarta.persistence.Version;
import java.time.Instant;
import java.time.LocalTime;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import org.springframework.data.domain.Persistable;
import ua.vtc.rozklad.notification.email.EmailKind;
import ua.vtc.rozklad.notification.email.EmailKinds;

/**
 * Notification settings of one account (token {@code sub}): the Telegram and e-mail master switches, quiet hours
 * and, per kind, only what deviates from {@link NotificationKind}'s defaults:
 * {@code {"ORDER_TEACHER": {"EMAIL": true}, "STUDENT_GRADES_DIGEST": {"TELEGRAM": false, "mode": "DAILY"}}}.
 * Unknown kinds, channels or modes in {@code overrides} (written by a newer version) are ignored.
 *
 * <p>The single source of the e-mail settings too: {@code /api/notify/email/me} reads and writes the EMAIL channel
 * here (V101 copied {@code email_preference} into this table).
 */
@Entity
@Table(name = "notification_preference")
public class NotificationPreference implements Persistable<UUID> {

    static final String MODE = "mode";

    @Id
    @Column(name = "account_id", nullable = false, updatable = false)
    private UUID accountId;

    @Column(name = "telegram_enabled", nullable = false)
    private boolean telegramEnabled = true;

    @Column(name = "email_enabled", nullable = false)
    private boolean emailEnabled = true;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "overrides", nullable = false, columnDefinition = "jsonb")
    private Map<String, Map<String, Object>> overrides = new LinkedHashMap<>();

    @Column(name = "quiet_hours_enabled", nullable = false)
    private boolean quietHoursEnabled = true;

    @Column(name = "quiet_from", nullable = false)
    private LocalTime quietFrom = QuietHours.DEFAULT_FROM;

    @Column(name = "quiet_to", nullable = false)
    private LocalTime quietTo = QuietHours.DEFAULT_TO;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @Version
    @Column(name = "version", nullable = false)
    private long version;

    @Transient
    private boolean persisted;

    /**
     * Whether the Telegram bot runs on this instance ({@code EmailKinds}): the e-mail defaults of the coursework
     * kinds depend on it. {@link NotificationPreferences} sets it on every settings object it hands out; on
     * its own (tests) the bot counts as on.
     */
    @Transient
    private boolean telegramInstance = true;

    protected NotificationPreference() {
    }

    NotificationPreference(UUID accountId, Instant now) {
        this.accountId = accountId;
        this.updatedAt = now;
    }

    /** The settings of an account that never saved any: every default, both master switches on. */
    public static NotificationPreference defaults(UUID accountId) {
        return new NotificationPreference(accountId, Instant.EPOCH);
    }

    /** Marks the settings for an instance with the bot on or off (see {@link #telegramInstance}). */
    NotificationPreference forTelegram(boolean telegram) {
        this.telegramInstance = telegram;
        return this;
    }

    /** The master switch of a channel; the inbox has none. */
    public boolean channelEnabled(Channel channel) {
        return switch (channel) {
            case INAPP -> true;
            case TELEGRAM -> telegramEnabled;
            case EMAIL -> emailEnabled;
        };
    }

    /**
     * The person's own choice for {@code kind} on {@code channel}, whatever the master switch says: it is kept while
     * the channel is off and comes back when it is switched on again. A fixed rule is its own answer.
     */
    public boolean chosen(NotificationKind kind, Channel channel) {
        return chosen(kind, channel, telegramInstance);
    }

    private boolean chosen(NotificationKind kind, Channel channel, boolean telegram) {
        ChannelRule rule = kind.rule(channel, telegram);
        if (!rule.switchable()) {
            return rule.defaultOn();
        }
        Object override = kindOverrides(kind).get(channel.name());
        return override instanceof Boolean on ? on : rule.defaultOn();
    }

    /** Whether {@code kind} goes through {@code channel}: always for a fixed rule, else master switch and choice. */
    public boolean allows(NotificationKind kind, Channel channel) {
        return allows(kind, channel, telegramInstance);
    }

    private boolean allows(NotificationKind kind, Channel channel, boolean telegram) {
        ChannelRule rule = kind.rule(channel, telegram);
        if (!rule.switchable()) {
            return rule.defaultOn();
        }
        return channelEnabled(channel) && chosen(kind, channel, telegram);
    }

    /** The chosen digest mode, the kind's default when none (or one it no longer supports) was saved. */
    public DigestMode digestMode(NotificationKind kind) {
        Object saved = kindOverrides(kind).get(MODE);
        return kind.digestModes().stream()
                .filter(mode -> mode.name().equals(saved))
                .findFirst()
                .orElse(kind.defaultDigestMode());
    }

    public QuietHours quietHours() {
        return new QuietHours(quietHoursEnabled, quietFrom, quietTo);
    }

    /** E-mail facade: whether a letter of {@code kind} goes to this account. */
    public boolean allows(EmailKind kind) {
        return allows(NotificationKind.of(kind), Channel.EMAIL);
    }

    /** E-mail facade: the person's choice for {@code kind}, whatever the e-mail master switch says. */
    public boolean chosen(EmailKind kind) {
        return chosen(NotificationKind.of(kind), Channel.EMAIL);
    }

    /** E-mail facade with the defaults of {@code kinds} (the bot on or off), whatever this object was marked with. */
    public boolean allows(EmailKind kind, EmailKinds kinds) {
        return allows(NotificationKind.of(kind), Channel.EMAIL, kinds.telegram());
    }

    /** E-mail facade: the choice for {@code kind} with the defaults of {@code kinds}. */
    public boolean chosen(EmailKind kind, EmailKinds kinds) {
        return chosen(NotificationKind.of(kind), Channel.EMAIL, kinds.telegram());
    }

    /**
     * Applies a change. Only deviations from the defaults are stored: a value equal to the default removes the
     * override, and a kind without overrides disappears from the map.
     *
     * @throws IllegalArgumentException for a fixed channel rule or an unsupported digest mode (the service
     *                                  validates requests before)
     */
    void apply(Change change, Instant now) {
        if (change.telegramEnabled() != null) {
            this.telegramEnabled = change.telegramEnabled();
        }
        if (change.emailEnabled() != null) {
            this.emailEnabled = change.emailEnabled();
        }
        if (change.quietHours() != null) {
            this.quietHoursEnabled = change.quietHours().enabled();
            this.quietFrom = change.quietHours().from();
            this.quietTo = change.quietHours().to();
        }
        Map<String, Map<String, Object>> next = new LinkedHashMap<>();
        overrides.forEach((kind, values) -> next.put(kind, new LinkedHashMap<>(values)));
        change.kinds().forEach((kind, kindChange) -> {
            Map<String, Object> values = next.computeIfAbsent(kind.name(), ignored -> new LinkedHashMap<>());
            kindChange.channels().forEach((channel, on) -> {
                ChannelRule rule = kind.rule(channel, telegramInstance);
                if (!rule.switchable()) {
                    throw new IllegalArgumentException(kind + " cannot be switched on " + channel);
                }
                if (on == rule.defaultOn()) {
                    values.remove(channel.name());
                } else {
                    values.put(channel.name(), on);
                }
            });
            if (kindChange.mode() != null) {
                if (!kind.digestModes().contains(kindChange.mode())) {
                    throw new IllegalArgumentException(kind + " does not support " + kindChange.mode());
                }
                if (kindChange.mode() == kind.defaultDigestMode()) {
                    values.remove(MODE);
                } else {
                    values.put(MODE, kindChange.mode().name());
                }
            }
            if (values.isEmpty()) {
                next.remove(kind.name());
            }
        });
        this.overrides = next;
        this.updatedAt = now;
    }

    private Map<String, Object> kindOverrides(NotificationKind kind) {
        Map<String, Object> values = overrides.get(kind.name());
        return values == null ? Map.of() : values;
    }

    @Override
    public UUID getId() {
        return accountId;
    }

    @Override
    public boolean isNew() {
        return !persisted;
    }

    @PostLoad
    @PostPersist
    void markPersisted() {
        this.persisted = true;
    }

    public UUID getAccountId() {
        return accountId;
    }

    public boolean isTelegramEnabled() {
        return telegramEnabled;
    }

    /** The e-mail master switch («Надсилати листи»). */
    public boolean isEmailEnabled() {
        return emailEnabled;
    }

    /** A copy of the stored deviations (tests and diagnostics). */
    public Map<String, Map<String, Object>> getOverrides() {
        Map<String, Map<String, Object>> copy = new LinkedHashMap<>();
        overrides.forEach((kind, values) -> copy.put(kind, Map.copyOf(values)));
        return copy;
    }

    /** The row version (e-mail facade); empty while the account never saved. */
    public Optional<Long> savedVersion() {
        return isNew() ? Optional.empty() : Optional.of(version);
    }

    /**
     * The version {@code /api/notify/preferences/me} hands out: 0 for the defaults, then one more with every save. It
     * is the row version plus one, so a client that read the defaults cannot overwrite the first save made elsewhere
     * (the first insert also gets row version 0).
     */
    public long revision() {
        return isNew() ? 0 : version + 1;
    }

    public long getVersion() {
        return version;
    }

    /**
     * What one save changes: null master switches and quiet hours stay as they are, kinds not listed keep their
     * state.
     */
    public record Change(Boolean telegramEnabled, Boolean emailEnabled, QuietHours quietHours,
                         Map<NotificationKind, KindChange> kinds) {

        public Change {
            kinds = kinds == null ? Map.of() : Map.copyOf(kinds);
        }

        public static Change emailOnly(boolean emailEnabled, Map<EmailKind, Boolean> kinds) {
            Map<NotificationKind, KindChange> changes = new LinkedHashMap<>();
            kinds.forEach((kind, on) -> changes.put(NotificationKind.of(kind),
                    new KindChange(Map.of(Channel.EMAIL, on), null)));
            return new Change(null, emailEnabled, null, changes);
        }
    }

    /** The channels to switch and the digest mode (null keeps the current mode). */
    public record KindChange(Map<Channel, Boolean> channels, DigestMode mode) {

        public KindChange {
            channels = channels == null ? Map.of() : Map.copyOf(channels);
        }
    }
}
