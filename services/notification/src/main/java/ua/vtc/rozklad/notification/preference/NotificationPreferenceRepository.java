package ua.vtc.rozklad.notification.preference;

import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface NotificationPreferenceRepository extends JpaRepository<NotificationPreference, UUID> {

    List<NotificationPreference> findByAccountIdIn(Collection<UUID> accountIds);

    /** Somebody with letters on switched an off-by-default kind on (otherwise its intents are not even written). */
    @Query(value = "SELECT EXISTS (SELECT 1 FROM notification_preference "
            + "WHERE email_enabled AND overrides -> :kind ->> 'EMAIL' = 'true')", nativeQuery = true)
    boolean anyoneWantsEmail(String kind);
}
