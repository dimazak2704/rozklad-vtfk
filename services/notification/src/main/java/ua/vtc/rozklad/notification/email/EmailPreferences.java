package ua.vtc.rozklad.notification.email;

import java.util.Collection;
import java.util.Map;
import java.util.UUID;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import ua.vtc.rozklad.notification.preference.NotificationPreference;
import ua.vtc.rozklad.notification.preference.NotificationPreference.Change;
import ua.vtc.rozklad.notification.preference.NotificationPreferences;

/**
 * Per-account e-mail settings: the EMAIL channel of the account's notification settings
 * ({@link NotificationPreferences}, one table and one version for every channel since lane 0b-3a).
 */
@Service
public class EmailPreferences {

    private final NotificationPreferences preferences;

    public EmailPreferences(NotificationPreferences preferences) {
        this.preferences = preferences;
    }

    /** The account's settings, the defaults when it never saved any. */
    public NotificationPreference of(UUID accountId) {
        return preferences.of(accountId);
    }

    public Map<UUID, NotificationPreference> of(Collection<UUID> accountIds) {
        return preferences.of(accountIds);
    }

    /**
     * Whether anybody may want letters of {@code kind}: always for kinds that are on by default; an off-by-default
     * kind only once somebody switched it on (so most absences write no intent at all).
     */
    public boolean mightWant(EmailKind kind) {
        return preferences.mightWantEmail(kind);
    }

    /**
     * Saves the e-mail master switch and the given kinds (the others, and every other channel, keep their state).
     *
     * @param expectedVersion the version the client read, or null to skip the check
     * @throws OptimisticLockingFailureException when somebody saved in between
     */
    public NotificationPreference update(UUID accountId, boolean enabled, Map<EmailKind, Boolean> kinds,
                                         Long expectedVersion) {
        return preferences.update(accountId, Change.emailOnly(enabled, kinds), expectedVersion);
    }
}
