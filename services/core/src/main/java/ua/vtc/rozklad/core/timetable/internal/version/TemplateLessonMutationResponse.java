package ua.vtc.rozklad.core.timetable.internal.version;

import java.util.List;
import ua.vtc.rozklad.core.shared.error.ConflictDto;

/**
 * Answer of a draft edit: the lesson after the edit ({@code null} after a delete), the hard
 * conflicts of the touched slots and the soft warnings the edit has caused (after a delete: every conflict of the
 * touched slot).
 */
public record TemplateLessonMutationResponse(TemplateLessonDto lesson, List<ConflictDto> conflicts) {

    public TemplateLessonMutationResponse {
        conflicts = List.copyOf(conflicts);
    }
}
