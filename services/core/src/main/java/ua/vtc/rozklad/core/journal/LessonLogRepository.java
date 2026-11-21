package ua.vtc.rozklad.core.journal;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface LessonLogRepository extends JpaRepository<LessonLog, UUID> {

    Optional<LessonLog> findByColumnId(UUID columnId);

    List<LessonLog> findAllByGradebookId(UUID gradebookId);
}
