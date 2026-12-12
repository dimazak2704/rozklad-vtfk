package ua.vtc.rozklad.notification.binding;

import java.util.Objects;
import java.util.UUID;

/**
 * What a code binds a chat to; {@code label} is the human name (group code, teacher name, a student's first name).
 * Invariants match the DB checks: groups for GROUP_CHAT/SUBSCRIBER/STUDENT, a teacher for TEACHER, a student and
 * the student's account for STUDENT.
 */
public record BindingTarget(BindingType type, UUID groupId, String groupCode, UUID teacherId, UUID studentId,
                            UUID accountId, String label) {

    public BindingTarget {
        Objects.requireNonNull(type, "type");
        Objects.requireNonNull(label, "label");
        if (type.needsGroup() && (groupId == null || groupCode == null)) {
            throw new IllegalArgumentException(type + " needs a group");
        }
        if (type == BindingType.TEACHER && teacherId == null) {
            throw new IllegalArgumentException("TEACHER needs a teacher");
        }
        if (type == BindingType.STUDENT && (studentId == null || accountId == null)) {
            throw new IllegalArgumentException("STUDENT needs a student and an account");
        }
    }

    public BindingTarget(BindingType type, UUID groupId, String groupCode, UUID teacherId, String label) {
        this(type, groupId, groupCode, teacherId, null, null, label);
    }

    public static BindingTarget group(BindingType type, UUID groupId, String groupCode) {
        return new BindingTarget(type, groupId, groupCode, null, groupCode);
    }

    public static BindingTarget teacher(UUID teacherId, String name) {
        return new BindingTarget(BindingType.TEACHER, null, null, teacherId, name);
    }

    public static BindingTarget adminChat() {
        return new BindingTarget(BindingType.ADMIN_CHAT, null, null, null, "Службовий чат");
    }

    /** {@code firstName} greets the student in the bot; the group is the one the student studies in today. */
    public static BindingTarget student(UUID studentId, UUID accountId, String firstName, UUID groupId,
                                        String groupCode) {
        String label = firstName == null || firstName.isBlank() ? "студенте" : firstName.strip();
        return new BindingTarget(BindingType.STUDENT, groupId, groupCode, null, studentId, accountId, label);
    }
}
