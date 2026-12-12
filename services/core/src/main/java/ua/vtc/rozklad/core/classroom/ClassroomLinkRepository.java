package ua.vtc.rozklad.core.classroom;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ClassroomLinkRepository extends JpaRepository<ClassroomLink, UUID> {

    Optional<ClassroomLink> findByGradebookId(UUID gradebookId);

    List<ClassroomLink> findByGradebookIdIn(Collection<UUID> gradebookIds);

    List<ClassroomLink> findBySemesterIdAndGroupId(UUID semesterId, UUID groupId);

    List<ClassroomLink> findBySemesterId(UUID semesterId);

    List<ClassroomLink> findByCourseIdIn(Collection<String> courseIds);
}
