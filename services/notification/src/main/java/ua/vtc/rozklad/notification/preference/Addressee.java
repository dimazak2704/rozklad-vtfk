package ua.vtc.rozklad.notification.preference;

import java.util.Objects;
import java.util.UUID;

/**
 * The account a notification is for, with what it is linked to in core: {@code teacherId} for a teacher's account,
 * {@code studentId} for a student's (both null for a dispatcher without a teacher). The sender resolves them; the
 * router uses them to find the account's own private chats.
 */
public record Addressee(UUID accountId, UUID teacherId, UUID studentId) {

    public Addressee {
        Objects.requireNonNull(accountId, "accountId");
    }

    public static Addressee account(UUID accountId) {
        return new Addressee(accountId, null, null);
    }

    public static Addressee teacher(UUID accountId, UUID teacherId) {
        return new Addressee(accountId, Objects.requireNonNull(teacherId, "teacherId"), null);
    }

    public static Addressee student(UUID accountId, UUID studentId) {
        return new Addressee(accountId, null, Objects.requireNonNull(studentId, "studentId"));
    }
}
