package ua.vtc.rozklad.core.rating;

import jakarta.persistence.LockModeType;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

public interface RatingExtraCatalogueRepository extends JpaRepository<RatingExtraCatalogue, UUID> {

    /** The row locked for a PUT of the list, so two admins never both pass the version check. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select c from RatingExtraCatalogue c where c.id = :id")
    Optional<RatingExtraCatalogue> findForUpdate(UUID id);
}
