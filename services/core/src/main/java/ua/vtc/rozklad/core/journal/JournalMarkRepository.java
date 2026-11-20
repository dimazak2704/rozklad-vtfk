package ua.vtc.rozklad.core.journal;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface JournalMarkRepository extends JpaRepository<JournalMark, UUID> {

    /** College marks, by position and code. */
    @Query("select m from JournalMark m where m.ownerTeacherId is null order by m.position, m.code")
    List<JournalMark> findCollege();

    /** What the teacher sees: the college's marks, then their own; each by position and code. */
    @Query("""
            select m from JournalMark m where m.ownerTeacherId is null or m.ownerTeacherId = :teacherId
            order by m.scope, m.position, m.code
            """)
    List<JournalMark> findVisibleTo(UUID teacherId);

    /** Marks of every owner whose code equals {@code codeKey} case-insensitively ({@code codeKey} is lower case). */
    @Query("select m from JournalMark m where lower(m.code) = :codeKey")
    List<JournalMark> findAllByCodeKey(String codeKey);

    @Query("select coalesce(max(m.position), 0) from JournalMark m where m.ownerTeacherId is null")
    int maxCollegePosition();

    @Query("select coalesce(max(m.position), 0) from JournalMark m where m.ownerTeacherId = :teacherId")
    int maxOwnPosition(UUID teacherId);

    @Query(value = "select 1 from pg_advisory_xact_lock(hashtextextended('journal:marks', 0))", nativeQuery = true)
    Integer lockDictionary();

    /** Gradebooks whose cells hold the mark. */
    @Query(value = "select distinct e.gradebook_id from journal_entry e where e.mark_id = :markId",
            nativeQuery = true)
    List<UUID> findGradebooksUsing(UUID markId);
}
