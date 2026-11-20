package ua.vtc.rozklad.core.journal;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface JournalLabelRepository extends JpaRepository<JournalLabel, UUID> {

    /** College labels, by position and name. */
    @Query("select l from JournalLabel l where l.ownerTeacherId is null order by l.position, l.name")
    List<JournalLabel> findCollege();

    /** What the teacher sees: the college's labels, then their own; each by position and name. */
    @Query("""
            select l from JournalLabel l where l.ownerTeacherId is null or l.ownerTeacherId = :teacherId
            order by l.scope, l.position, l.name
            """)
    List<JournalLabel> findVisibleTo(UUID teacherId);

    /** Labels of every owner whose name equals {@code nameKey} case-insensitively ({@code nameKey} is lower case). */
    @Query("select l from JournalLabel l where lower(l.name) = :nameKey")
    List<JournalLabel> findAllByNameKey(String nameKey);

    @Query("select coalesce(max(l.position), 0) from JournalLabel l where l.ownerTeacherId is null")
    int maxCollegePosition();

    @Query("select coalesce(max(l.position), 0) from JournalLabel l where l.ownerTeacherId = :teacherId")
    int maxOwnPosition(UUID teacherId);

    @Query(value = "select 1 from pg_advisory_xact_lock(hashtextextended('journal:labels', 0))", nativeQuery = true)
    Integer lockDictionary();

    /** Gradebooks whose cells, columns or student labels (a group-wide one: every gradebook of its group) use it. */
    @Query(value = """
            select e.gradebook_id from journal_entry e where e.label_id = :labelId
            union
            select c.gradebook_id from journal_column c where c.label_id = :labelId
            union
            select g.id from journal_student_label b join gradebook g on g.group_id = b.group_id
            where b.label_id = :labelId and (b.gradebook_id is null or b.gradebook_id = g.id)
            """, nativeQuery = true)
    List<UUID> findGradebooksUsing(UUID labelId);
}
