package ua.vtc.rozklad.core.curator;

import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface CuratorNoteRepository extends JpaRepository<CuratorNote, UUID> {

    /** Notes of the students written in the group, the latest first. */
    @Query("""
            select n from CuratorNote n
            where n.groupId = :groupId and n.studentId in :studentIds
            order by n.createdAt desc, n.id""")
    List<CuratorNote> findInGroup(@Param("groupId") UUID groupId, @Param("studentIds") Collection<UUID> studentIds);

    /** How many notes each student has in the group; a student without any is absent. */
    @Query("""
            select n.studentId, count(n) from CuratorNote n
            where n.groupId = :groupId group by n.studentId""")
    List<Object[]> countByStudent(@Param("groupId") UUID groupId);
}
