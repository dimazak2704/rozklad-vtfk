package ua.vtc.rozklad.notification.preference;

import java.time.Clock;
import java.util.Collection;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.notification.config.StandClock;
import ua.vtc.rozklad.notification.email.EmailKind;
import ua.vtc.rozklad.notification.email.EmailKinds;
import ua.vtc.rozklad.notification.preference.NotificationPreference.Change;

/** Per-account notification settings: only deviations from {@link NotificationKind}'s defaults are stored. */
@Service
public class NotificationPreferences {

    private final NotificationPreferenceRepository repository;
    private final EmailKinds kinds;
    private final Clock clock;

    public NotificationPreferences(NotificationPreferenceRepository repository, EmailKinds kinds, Clock clock) {
        this.repository = repository;
        this.kinds = kinds;
        this.clock = StandClock.real(clock);
    }

    /** Whether the bot runs on this instance: the e-mail defaults and listed kinds depend on it. */
    public boolean telegram() {
        return kinds.telegram();
    }

    /** The account's settings (one statement), the defaults when it never saved any. */
    @Transactional(readOnly = true)
    public NotificationPreference of(UUID accountId) {
        return repository.findById(accountId).orElseGet(() -> NotificationPreference.defaults(accountId))
                .forTelegram(kinds.telegram());
    }

    @Transactional(readOnly = true)
    public Map<UUID, NotificationPreference> of(Collection<UUID> accountIds) {
        Map<UUID, NotificationPreference> stored = repository.findByAccountIdIn(accountIds).stream()
                .collect(Collectors.toMap(NotificationPreference::getAccountId, Function.identity()));
        return accountIds.stream().distinct().collect(Collectors.toMap(Function.identity(),
                id -> stored.getOrDefault(id, NotificationPreference.defaults(id)).forTelegram(kinds.telegram())));
    }

    /**
     * Whether anybody may want letters of {@code kind}: always for kinds that are on by default; an off-by-default
     * kind only once somebody switched it on (so most absences write no intent at all).
     */
    @Transactional(readOnly = true)
    public boolean mightWantEmail(EmailKind kind) {
        return kinds.defaultOn(kind) || !kind.switchable() || repository.anyoneWantsEmail(kind.name());
    }

    /**
     * Saves a change (the rest keeps its state).
     *
     * @param expectedVersion the version the client read (0 when it read the defaults), or null to skip the check
     * @throws OptimisticLockingFailureException when somebody saved in between
     */
    @Transactional
    public NotificationPreference update(UUID accountId, Change change, Long expectedVersion) {
        return save(accountId, change, preference -> expectedVersion == null
                || expectedVersion == (preference.isNew() ? 0 : preference.getVersion()));
    }

    /**
     * Saves a change made on a page that read {@code expectedRevision} ({@link NotificationPreference#revision()}).
     *
     * @throws OptimisticLockingFailureException when somebody saved in between
     */
    @Transactional
    public NotificationPreference updateRevision(UUID accountId, Change change, long expectedRevision) {
        return save(accountId, change, preference -> preference.revision() == expectedRevision);
    }

    private NotificationPreference save(UUID accountId, Change change, Predicate<NotificationPreference> current) {
        NotificationPreference preference = repository.findById(accountId)
                .orElseGet(() -> new NotificationPreference(accountId, clock.instant()))
                .forTelegram(kinds.telegram());
        if (!current.test(preference)) {
            throw new OptimisticLockingFailureException("Notification settings of " + accountId + " changed");
        }
        preference.apply(change, clock.instant());
        return repository.saveAndFlush(preference);
    }
}
