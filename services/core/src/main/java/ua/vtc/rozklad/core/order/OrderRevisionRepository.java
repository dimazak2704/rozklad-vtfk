package ua.vtc.rozklad.core.order;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface OrderRevisionRepository extends JpaRepository<OrderRevision, UUID> {

    /** Earlier versions of an order, newest first. */
    List<OrderRevision> findAllByOrderIdOrderByRevisionDesc(UUID orderId);
}
