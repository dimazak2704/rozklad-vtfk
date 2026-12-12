package ua.vtc.rozklad.core.classroom.internal;

import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.classroom.ClassroomCode;
import ua.vtc.rozklad.core.classroom.ClassroomLink;
import ua.vtc.rozklad.core.classroom.ClassroomLinkRepository;
import ua.vtc.rozklad.core.classroom.ClassroomQueries;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDirectory.DisciplineCard;

/** {@link ClassroomQueries}: the links of the group (one statement) and their discipline names (one more). */
@Service
@Transactional(readOnly = true)
class ClassroomQueriesService implements ClassroomQueries {

    private final ClassroomLinkRepository links;
    private final ClassroomDirectory directory;

    ClassroomQueriesService(ClassroomLinkRepository links, ClassroomDirectory directory) {
        this.links = links;
        this.directory = directory;
    }

    @Override
    public List<ClassroomCode> codesOfGroup(UUID groupId, UUID semesterId) {
        List<ClassroomLink> group = links.findBySemesterIdAndGroupId(semesterId, groupId);
        Map<UUID, DisciplineCard> disciplines = directory.disciplines(group.stream()
                .map(ClassroomLink::getDisciplineId).collect(Collectors.toSet()));
        return group.stream()
                .map(link -> {
                    DisciplineCard discipline = disciplines.get(link.getDisciplineId());
                    return new ClassroomCode(link.getGradebookId(), link.getDisciplineId(),
                            discipline == null ? "" : discipline.name(), link.getCourseName(),
                            link.getEnrollmentCode(), link.getAlternateLink(), link.getCourseState());
                })
                .sorted(Comparator.comparing(ClassroomCode::disciplineName, UkrainianOrder.NATURAL)
                        .thenComparing(ClassroomCode::gradebookId))
                .toList();
    }
}
