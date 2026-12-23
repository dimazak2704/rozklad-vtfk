package ua.vtc.rozklad.notification.email;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.config.MailChannelProperties;
import ua.vtc.rozklad.notification.core.CoreDtos.MailRecipient;

/**
 * Whether a letter reaches a teacher at all: an active account linked to him, a verified address and the kind not
 * switched off — the same rules the worker applies ({@link EmailExpander}). Without the bot this is what
 * «the teacher is unreachable» means ({@code TEACHER_NO_EMAIL}, {@code GET /api/notify/email/reach}).
 */
@Component
public class MailReach {

    /** Why no letter reaches a teacher; {@link #text()} is what the dispatcher reads (stored in letters as it is). */
    public enum Obstacle {

        NO_ACCOUNT("немає облікового запису"),
        NO_ADDRESS("немає e-mail"),
        UNVERIFIED("адресу не підтверджено"),
        OPTED_OUT("листи вимкнено"),
        /** Known only after the attempt: the address looked fine, but the letter failed ({@link EmailUndelivered}). */
        UNDELIVERED("лист не вдалося доставити"),
        /** The whole channel is off or not set up: nobody gets letters. */
        MAIL_OFF("листи не надсилаються");

        private final String text;

        Obstacle(String text) {
            this.text = text;
        }

        public String text() {
            return text;
        }
    }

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
     * The teacher's accounts and their settings, read once. Call it outside a transaction that holds row locks:
     * it asks core over HTTP.
     *
     * @throws ua.vtc.rozklad.notification.core.UpstreamUnavailableException core cannot be asked
     * @throws ua.vtc.rozklad.notification.core.UpstreamRejectedException    core refused the call
     */
    public Reach teacher(UUID teacherId) {
        List<MailRecipient> people = recipients.teacher(teacherId);
        Map<UUID, EmailPreference> settings = preferences.of(people.stream().map(MailRecipient::accountId).toList());
        return new Reach(people, settings);
    }

    /** One teacher's accounts with their settings. */
    public final class Reach {

        private final List<MailRecipient> people;
        private final Map<UUID, EmailPreference> settings;

        private Reach(List<MailRecipient> people, Map<UUID, EmailPreference> settings) {
            this.people = people;
            this.settings = settings;
        }

        /** Why no letter of {@code kind} reaches the teacher, or empty when one does. */
        public Optional<Obstacle> obstacle(EmailKind kind) {
            if (people.isEmpty()) {
                return Optional.of(Obstacle.NO_ACCOUNT);
            }
            Obstacle first = null;
            for (MailRecipient person : people) {
                MailAddresses.Verification address = MailAddresses.verify(person.email(), person.googleLinked(),
                        properties.trustedDomains());
                Obstacle why;
                if (address.status() == MailAddresses.Status.MISSING) {
                    why = Obstacle.NO_ADDRESS;
                } else if (!address.verified()) {
                    why = Obstacle.UNVERIFIED;
                } else if (!settings.get(person.accountId()).allows(kind, kinds)) {
                    why = Obstacle.OPTED_OUT;
                } else {
                    return Optional.empty();
                }
                first = first == null ? why : first;
            }
            return Optional.of(first);
        }
    }
}
