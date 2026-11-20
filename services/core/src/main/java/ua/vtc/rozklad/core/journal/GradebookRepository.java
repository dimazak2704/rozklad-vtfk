package ua.vtc.rozklad.core.journal;

import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface GradebookRepository extends JpaRepository<Gradebook, UUID> {

    List<Gradebook> findAllBySemesterIdAndGroupId(UUID semesterId, UUID groupId);

    /**
     * Locks the group's gradebooks of the semester ({@code SELECT … FOR UPDATE}) in id order before their columns
     * are diffed and written, so two syncs of one group never interleave (design §11.3).
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select g from Gradebook g where g.semesterId = :semesterId and g.groupId = :groupId order by g.id")
    List<Gradebook> lockAllBySemesterIdAndGroupId(UUID semesterId, UUID groupId);

    /** Semesters that have gradebooks: the journal is kept for them only. */
    @Query("select distinct g.semesterId from Gradebook g")
    List<UUID> findSemesterIds();

    long countBySemesterId(UUID semesterId);

    /** Groups that have gradebooks in the semester. */
    @Query("select distinct g.groupId from Gradebook g where g.semesterId = :semesterId")
    List<UUID> findGroupIds(UUID semesterId);

    /**
     * Creates the gradebook unless it exists. A concurrent creator of the same gradebook makes this wait for its
     * commit and then do nothing, so callers create gradebooks in a stable order (by discipline id).
     */
    @Modifying
    @Query(value = """
            INSERT INTO gradebook (id, semester_id, group_id, discipline_id, revision, created_at, updated_at, version)
            VALUES (:id, :semesterId, :groupId, :disciplineId, 0, :now, :now, 0)
            ON CONFLICT (semester_id, group_id, discipline_id) DO NOTHING
            """, nativeQuery = true)
    int insertIfAbsent(UUID id, UUID semesterId, UUID groupId, UUID disciplineId, Instant now);

    @Query(value = "select 1 from pg_advisory_xact_lock(hashtextextended(:key, 0))", nativeQuery = true)
    Integer acquireAdvisoryLock(String key);

    /**
     * Serializes everything that creates gradebooks of the group or syncs their columns until the end of the
     * transaction. Take it before {@link #lockAllBySemesterIdAndGroupId}; several groups in id order.
     */
    default void lockGroupJournal(UUID semesterId, UUID groupId) {
        acquireAdvisoryLock("journal:" + semesterId + ":" + groupId);
    }
}
