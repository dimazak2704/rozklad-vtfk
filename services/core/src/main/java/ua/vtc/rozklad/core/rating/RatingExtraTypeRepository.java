package ua.vtc.rozklad.core.rating;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface RatingExtraTypeRepository extends JpaRepository<RatingExtraType, UUID> {

    /** Active types first, each part by position, then name. */
    List<RatingExtraType> findAllByOrderByActiveDescPositionAscNameAsc();

    List<RatingExtraType> findByActiveTrueOrderByPositionAscNameAsc();
}
