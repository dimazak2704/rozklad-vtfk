package ua.vtc.rozklad.core.journal;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface JournalStudentLabelRepository extends JpaRepository<JournalStudentLabel, UUID> {

    /** Labels shown in the gradebook: its own and the group-wide ones of its group, by student and start. */
    @Query("""
            select l from JournalStudentLabel l
            where l.groupId = :groupId and (l.gradebookId is null or l.gradebookId = :gradebookId)
            order by l.studentId, l.validFrom, l.id
            """)
    List<JournalStudentLabel> findShownIn(UUID gradebookId, UUID groupId);
}
