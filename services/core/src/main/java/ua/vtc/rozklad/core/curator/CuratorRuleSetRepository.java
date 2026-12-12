package ua.vtc.rozklad.core.curator;

import jakarta.persistence.LockModeType;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface CuratorRuleSetRepository extends JpaRepository<CuratorRuleSet, UUID> {

    /** The row locked until the end of the transaction: a PUT compares the version and writes. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select r from CuratorRuleSet r where r.id = :id")
    Optional<CuratorRuleSet> findForUpdate(@Param("id") UUID id);
}
