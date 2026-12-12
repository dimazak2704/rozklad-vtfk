package ua.vtc.rozklad.notification.preference;

import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.Arrays;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import ua.vtc.rozklad.notification.config.TelegramProperties;
import ua.vtc.rozklad.notification.email.MailChannel;
import ua.vtc.rozklad.notification.preference.NotificationPreference.Change;
import ua.vtc.rozklad.notification.preference.NotificationPreference.KindChange;
import ua.vtc.rozklad.notification.web.BusinessRuleException;
import ua.vtc.rozklad.notification.web.ConflictException;
import ua.vtc.rozklad.notification.web.FieldValidationException;

/**
 * {@code /api/notify/preferences/me}: the caller's own settings for every channel, always for the token's account.
 * The kinds offered follow the token roles ({@link NotificationAudience#forRoles}); the web hides curator kinds from
 * teachers who curate no group. Reading costs one statement and asks no other service.
 */
@Service
public class NotificationSettings {

    public static final String CHANGED = "PREFERENCES_CHANGED";
    public static final String KIND_NOT_ALLOWED = "KIND_NOT_ALLOWED";
    public static final String CHANNEL_NOT_SWITCHABLE = "CHANNEL_NOT_SWITCHABLE";
    public static final String DIGEST_MODE_NOT_SUPPORTED = "DIGEST_MODE_NOT_SUPPORTED";

    static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm");

    private final NotificationPreferences preferences;
    private final TelegramProperties telegram;
    private final MailChannel mail;

    public NotificationSettings(NotificationPreferences preferences, TelegramProperties telegram, MailChannel mail) {
        this.preferences = preferences;
        this.telegram = telegram;
        this.mail = mail;
    }

    public View of(UUID accountId, Set<String> tokenRoles) {
        return view(preferences.of(accountId), NotificationAudience.forRoles(tokenRoles));
    }

    /**
     * Saves the caller's change; kinds and channels not mentioned keep their state.
     *
     * @throws FieldValidationException 400 for an unknown kind, channel or digest mode, or a malformed time
     * @throws BusinessRuleException    422 {@code KIND_NOT_ALLOWED} (another audience's kind),
     *                                  {@code CHANNEL_NOT_SWITCHABLE}, {@code DIGEST_MODE_NOT_SUPPORTED}
     * @throws ConflictException        409 {@code PREFERENCES_CHANGED} when {@code version} is outdated
     */
    public View update(UUID accountId, Set<String> tokenRoles, Update update) {
        if (update.version() == null) {
            throw new FieldValidationException("version", "Вкажіть версію налаштувань, отриману разом із ними.");
        }
        Set<NotificationAudience> audiences = NotificationAudience.forRoles(tokenRoles);
        Change change = new Change(update.telegramEnabled(), update.emailEnabled(), quietHours(update.quietHours()),
                kinds(update.kinds(), audiences, preferences.telegram()));
        NotificationPreference saved;
        try {
            saved = preferences.updateRevision(accountId, change, update.version());
        } catch (OptimisticLockingFailureException | DataIntegrityViolationException e) {
            // DataIntegrityViolation: two first saves of the same account raced for the primary key
            throw new ConflictException(CHANGED,
                    "Налаштування сповіщень уже змінено в іншій вкладці чи на іншому пристрої. Оновіть сторінку.");
        }
        return view(saved, audiences);
    }

    private static Map<NotificationKind, KindChange> kinds(Map<String, KindUpdate> requested,
                                                           Set<NotificationAudience> audiences, boolean telegram) {
        Map<NotificationKind, KindChange> changes = new LinkedHashMap<>();
        if (requested == null) {
            return changes;
        }
        for (Map.Entry<String, KindUpdate> entry : requested.entrySet()) {
            String field = "kinds." + entry.getKey();
            NotificationKind kind = NotificationKind.parse(entry.getKey())
                    .orElseThrow(() -> new FieldValidationException(field, "Невідомий вид сповіщень."));
            if (!kind.listed(telegram) || !audiences.contains(kind.audience())) {
                throw new BusinessRuleException(KIND_NOT_ALLOWED,
                        "Цей вид сповіщень не можна змінити для вашого облікового запису: " + kind.label() + ".");
            }
            KindUpdate value = entry.getValue();
            if (value == null) {
                throw new FieldValidationException(field, "Вкажіть канали або режим.");
            }
            changes.put(kind, new KindChange(channels(kind, field, value.channels()),
                    digestMode(kind, field, value.digestMode())));
        }
        return changes;
    }

    private static Map<Channel, Boolean> channels(NotificationKind kind, String field, Map<String, Boolean> requested) {
        Map<Channel, Boolean> channels = new EnumMap<>(Channel.class);
        if (requested == null) {
            return channels;
        }
        for (Map.Entry<String, Boolean> entry : requested.entrySet()) {
            String channelField = field + ".channels." + entry.getKey();
            Channel channel = Arrays.stream(Channel.values())
                    .filter(candidate -> candidate.name().equals(entry.getKey()))
                    .findFirst()
                    .orElseThrow(() -> new FieldValidationException(channelField, "Невідомий канал."));
            if (entry.getValue() == null) {
                throw new FieldValidationException(channelField, "Вкажіть true або false.");
            }
            if (!kind.rule(channel).switchable()) {
                throw new BusinessRuleException(CHANNEL_NOT_SWITCHABLE,
                        "«" + kind.label() + "»: цей канал не можна " + (kind.rule(channel).used()
                                ? "вимкнути." : "увімкнути — він для цього виду не використовується."));
            }
            channels.put(channel, entry.getValue());
        }
        return channels;
    }

    private static DigestMode digestMode(NotificationKind kind, String field, String requested) {
        if (requested == null) {
            return null;
        }
        DigestMode mode = Arrays.stream(DigestMode.values())
                .filter(candidate -> candidate.name().equals(requested))
                .findFirst()
                .orElseThrow(() -> new FieldValidationException(field + ".digestMode", "Невідомий режим."));
        if (!kind.digestModes().contains(mode)) {
            throw new BusinessRuleException(DIGEST_MODE_NOT_SUPPORTED,
                    "«" + kind.label() + "» не надсилається в такому режимі.");
        }
        return mode;
    }

    private static QuietHours quietHours(QuietHoursValue requested) {
        if (requested == null) {
            return null;
        }
        if (requested.enabled() == null) {
            throw new FieldValidationException("quietHours.enabled", "Вкажіть true або false.");
        }
        LocalTime from = time("quietHours.from", requested.from());
        LocalTime to = time("quietHours.to", requested.to());
        if (from.equals(to)) {
            throw new FieldValidationException("quietHours.to", "Тихі години мають закінчуватися в інший час, "
                    + "ніж починаються.");
        }
        return new QuietHours(requested.enabled(), from, to);
    }

    private static LocalTime time(String field, String value) {
        if (value == null) {
            throw new FieldValidationException(field, "Вкажіть час у форматі ГГ:ХХ.");
        }
        try {
            return LocalTime.parse(value, TIME);
        } catch (DateTimeParseException e) {
            throw new FieldValidationException(field, "Вкажіть час у форматі ГГ:ХХ, наприклад 22:00.");
        }
    }

    private View view(NotificationPreference preference, Set<NotificationAudience> audiences) {
        boolean telegramInstance = preferences.telegram();
        List<NotificationKind> kinds = Arrays.stream(NotificationKind.values())
                .filter(kind -> kind.listed(telegramInstance) && audiences.contains(kind.audience()))
                .toList();
        List<ChannelSetting> channels = Arrays.stream(Channel.values())
                .filter(channel -> kinds.stream().anyMatch(kind -> kind.rule(channel).used()))
                .map(channel -> new ChannelSetting(channel, available(channel), preference.channelEnabled(channel),
                        channel != Channel.INAPP))
                .toList();
        return new View(preference.revision(), channels, preference.quietHours(), kinds.stream()
                .map(kind -> new KindSetting(kind, Arrays.stream(Channel.values())
                        .filter(channel -> kind.rule(channel).used())
                        .map(channel -> new KindChannel(channel, preference.chosen(kind, channel),
                                kind.rule(channel, telegramInstance).defaultOn(), kind.rule(channel).switchable()))
                        .toList(), preference.digestMode(kind)))
                .toList());
    }

    private boolean available(Channel channel) {
        return switch (channel) {
            case INAPP -> true;
            case TELEGRAM -> telegram.enabled();
            case EMAIL -> mail.enabled();
        };
    }

    /** The settings page of one account; {@code version}: 0 for the defaults, one more with every save. */
    public record View(long version, List<ChannelSetting> channels, QuietHours quietHours, List<KindSetting> kinds) {
    }

    /**
     * {@code available}: the server can deliver through it at all; {@code enabled}: the person's master switch;
     * {@code switchable}: false for the inbox (it has no master switch).
     */
    public record ChannelSetting(Channel channel, boolean available, boolean enabled, boolean switchable) {
    }

    /** One kind: its used channels with the person's choice, and the chosen digest mode. */
    public record KindSetting(NotificationKind kind, List<KindChannel> channels, DigestMode digestMode) {
    }

    /** {@code enabled}: the person's choice, kept while the channel's master switch is off. */
    public record KindChannel(Channel channel, boolean enabled, boolean defaultEnabled, boolean switchable) {
    }

    /** A save: null master switches and quiet hours stay as they are; {@code version} from GET is required. */
    public record Update(Long version, Boolean telegramEnabled, Boolean emailEnabled, QuietHoursValue quietHours,
                         Map<String, KindUpdate> kinds) {
    }

    /** Times as {@code HH:mm} in Kyiv time. */
    public record QuietHoursValue(Boolean enabled, String from, String to) {

        public static QuietHoursValue of(QuietHours hours) {
            return new QuietHoursValue(hours.enabled(), hours.from().format(TIME), hours.to().format(TIME));
        }
    }

    /** {@code channels}: channel name → on; {@code digestMode}: null keeps the current mode. */
    public record KindUpdate(Map<String, Boolean> channels, String digestMode) {
    }
}
