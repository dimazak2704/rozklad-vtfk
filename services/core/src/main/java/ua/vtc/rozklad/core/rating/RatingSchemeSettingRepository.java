package ua.vtc.rozklad.core.rating;

import jakarta.persistence.LockModeType;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

public interface RatingSchemeSettingRepository extends JpaRepository<RatingSchemeSetting, UUID> {

    /** The row locked for a PUT, so two admins never both pass the version check. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select s from RatingSchemeSetting s where s.id = :id")
    Optional<RatingSchemeSetting> findForUpdate(UUID id);
}
