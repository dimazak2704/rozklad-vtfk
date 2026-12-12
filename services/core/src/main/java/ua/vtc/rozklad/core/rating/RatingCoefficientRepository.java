package ua.vtc.rozklad.core.rating;

import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

public interface RatingCoefficientRepository extends JpaRepository<RatingCoefficient, UUID> {

    List<RatingCoefficient> findBySemesterIdAndSpecialtyIdAndCourse(UUID semesterId, UUID specialtyId, int course);

    /** The rows of one cohort locked for a PUT (row versions are compared under the lock). */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("""
            select c from RatingCoefficient c
            where c.semesterId = :semesterId and c.specialtyId = :specialtyId and c.course = :course
            order by c.id""")
    List<RatingCoefficient> findCohortForUpdate(UUID semesterId, UUID specialtyId, int course);

    /** Other semesters that have coefficients for the specialty and course («copy previous»). */
    @Query("""
            select distinct c.semesterId from RatingCoefficient c
            where c.specialtyId = :specialtyId and c.course = :course and c.semesterId <> :semesterId""")
    List<UUID> otherSemesters(UUID semesterId, UUID specialtyId, int course);
}
