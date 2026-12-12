package ua.vtc.rozklad.core.classroom.internal;

import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.classroom.ClassroomCode;
import ua.vtc.rozklad.core.classroom.ClassroomCodesSender;

/**
 * The codes sender while no bean implements {@link ClassroomCodesSender} (until lane 4-4b delivers the bot side of
 * {@code CLASSROOM_CODES}): not available, sends nothing.
 */
final class NoopClassroomCodesSender implements ClassroomCodesSender {

    @Override
    public boolean available() {
        return false;
    }

    @Override
    public int send(UUID groupId, List<ClassroomCode> codes) {
        throw new IllegalStateException("Classroom codes cannot be sent yet: no sender (lane 4-4b)");
    }
}
