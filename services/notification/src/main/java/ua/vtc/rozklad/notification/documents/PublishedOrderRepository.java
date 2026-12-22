package ua.vtc.rozklad.notification.documents;

import jakarta.persistence.LockModeType;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

public interface PublishedOrderRepository extends JpaRepository<PublishedOrder, UUID> {

    /** Locked, so two revisions handled at the same time cannot overwrite each other out of order. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select o from PublishedOrder o where o.orderId = :orderId")
    Optional<PublishedOrder> findForUpdate(UUID orderId);
}
