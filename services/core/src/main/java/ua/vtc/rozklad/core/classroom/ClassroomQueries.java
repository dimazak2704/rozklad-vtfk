package ua.vtc.rozklad.core.classroom;

import java.util.List;
import java.util.UUID;

/**
 * Read API of the classroom module. The module is a leaf: this interface serves its own web layer, the codes sender
 * and later the notification internals (4-4b). Callers do their own access checks.
 */
public interface ClassroomQueries {

    /**
     * The linked classes of the group's gradebooks in the semester, by discipline name; gradebooks without a class
     * are left out. At most three statements.
     */
    List<ClassroomCode> codesOfGroup(UUID groupId, UUID semesterId);
}
