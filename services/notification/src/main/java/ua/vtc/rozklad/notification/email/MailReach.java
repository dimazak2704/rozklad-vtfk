package ua.vtc.rozklad.notification.email;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.config.MailChannelProperties;
import ua.vtc.rozklad.notification.core.CoreDtos.MailRecipient;
import ua.vtc.rozklad.notification.preference.NotificationPreference;

/**
 * Whether a letter reaches a teacher at all: an active account linked to him, a verified address and the kind not
 * switched off — the same rules the worker applies ({@link EmailExpander}). Without the bot this is what
 * «the teacher is unreachable» means ({@code TEACHER_NO_EMAIL}).
 */
@Component
public class MailReach {

    static final String NO_ACCOUNT = "немає облікового запису";
    static final String NO_ADDRESS = "немає e-mail";
    static final String UNVERIFIED = "адресу не підтверджено";
    static final String OPTED_OUT = "листи вимкнено";

    private final EmailRecipients recipients;
    private final EmailPreferences preferences;
    private final EmailKinds kinds;
    private final MailChannelProperties properties;

    public MailReach(EmailRecipients recipients, EmailPreferences preferences, EmailKinds kinds,
                     MailChannelProperties properties) {
        this.recipients = recipients;
        this.preferences = preferences;
        this.kinds = kinds;
        this.properties = properties;
    }

    /**
     * The teacher's accounts and their settings, read once (core's answer is cached). Call it outside a transaction
     * that holds row locks: it may ask core over HTTP.
     *
     * @throws ua.vtc.rozklad.notification.core.UpstreamUnavailableException core cannot be asked
     * @throws ua.vtc.rozklad.notification.core.UpstreamRejectedException    core refused the call
     */
    public Reach teacher(UUID teacherId) {
        List<MailRecipient> people = recipients.teacher(teacherId);
        Map<UUID, NotificationPreference> settings = preferences.of(people.stream().map(MailRecipient::accountId).toList());
        return new Reach(people, settings);
    }

    /** One teacher's accounts with their settings. */
    public final class Reach {

        private final List<MailRecipient> people;
        private final Map<UUID, NotificationPreference> settings;

        private Reach(List<MailRecipient> people, Map<UUID, NotificationPreference> settings) {
            this.people = people;
            this.settings = settings;
        }

        /** Why no letter of {@code kind} reaches the teacher (Ukrainian, for the dispatcher), or empty when one does. */
        public Optional<String> whyNot(EmailKind kind) {
            if (people.isEmpty()) {
                return Optional.of(NO_ACCOUNT);
            }
            String reason = null;
            for (MailRecipient person : people) {
                MailAddresses.Verification address = MailAddresses.verify(person.email(), person.googleLinked(),
                        properties.trustedDomains());
                String why;
                if (address.status() == MailAddresses.Status.MISSING) {
                    why = NO_ADDRESS;
                } else if (!address.verified()) {
                    why = UNVERIFIED;
                } else if (!settings.get(person.accountId()).allows(kind, kinds)) {
                    why = OPTED_OUT;
                } else {
                    return Optional.empty();
                }
                reason = reason == null ? why : reason;
            }
            return Optional.of(reason);
        }
    }
}
