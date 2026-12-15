package ua.vtc.rozklad.core.identity.internal;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.UUID;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.identity.InviteStatus;

/** DTOs of invites (admin and public) and of the internal teacher endpoint. */
public final class InviteDtos {

    /**
     * Password length of the sign-in service (OWASP ASVS 2.1.1); core checks it early, {@code auth} enforces it
     * together with a letter, a digit and a symbol.
     */
    public static final int MIN_PASSWORD = 8;
    public static final int MAX_PASSWORD = 64;
    /** BCrypt reads 72 bytes; a Cyrillic letter takes two in UTF-8. */
    public static final int MAX_PASSWORD_CYRILLIC = 36;

    private InviteDtos() {
    }

    /**
     * {@code email} (optional): the teacher's address, set on his account right away (an account without a password
     * is created if he has none), so letters reach him from the start; the invite then sets the username and the
     * password of that account.
     */
    public record CreateInviteRequest(
            @NotNull UUID teacherId,
            @Email(message = "Перевірте адресу e-mail") @Size(max = 254, message = "E-mail задовгий") String email) {

        public CreateInviteRequest(UUID teacherId) {
            this(teacherId, null);
        }
    }

    /**
     * The token is shown once: only its hash is stored. {@code email}: the address the teacher's account has now
     * ({@code null} when none was given and the account has none).
     */
    public record InviteCreatedDto(UUID id, String token, String url, Instant expiresAt, TeacherRef teacher,
                                   String email) {

        @Override
        public String toString() {
            return "InviteCreatedDto[id=" + id + ", token=***]";
        }
    }

    /** Element of {@code GET /api/admin/invites}; the link cannot be shown again. */
    public record InviteDto(UUID id, TeacherRef teacher, InviteStatus status, Instant expiresAt, Instant usedAt,
                            Instant revokedAt, Instant createdAt, String createdBy) {
    }

    /** What a one-time link is for: a teacher's registration or a new password of an existing account. */
    public enum InviteKind {
        INVITE,
        PASSWORD
    }

    /**
     * {@code GET /api/public/invites/{token}}: {@code valid} = status ACTIVE. {@code teacherName} is the name
     * of the person (the teacher, or the account of a password link). {@code username} is the account's
     * existing username for a password link (the page shows it read-only), otherwise {@code null}.
     * {@code email} (additive): the address the person will sign in with, only while the link is valid and the
     * account has one (for an invite: the teacher's account that the invite may still set up); the page then asks
     * for no username. {@code null} otherwise.
     */
    public record InviteInfoDto(boolean valid, InviteStatus status, String teacherName, Instant expiresAt,
                                InviteKind kind, String username, String email) {

        public InviteInfoDto(boolean valid, InviteStatus status, String teacherName, Instant expiresAt,
                             InviteKind kind, String username) {
            this(valid, status, teacherName, expiresAt, kind, username, null);
        }
    }

    /**
     * {@code username} is optional: blank (or absent) for an account with an e-mail, which keeps its username or gets
     * one derived from the address. An explicit username is checked by the same rule as before.
     */
    public record AcceptInviteRequest(
            @Pattern(regexp = "\\s*|[A-Za-z][A-Za-z0-9._-]{2,49}",
                    message = "Ім'я користувача — 3–50 латинських літер, цифр або «.», «_», «-»; починається з літери")
            String username,
            @NotBlank @Size(min = MIN_PASSWORD, max = MAX_PASSWORD,
                    message = "Пароль має містити від " + MIN_PASSWORD + " до " + MAX_PASSWORD + " символів")
            String password) {

        @Override
        public String toString() {
            return "AcceptInviteRequest[username=" + username + ", password=***]";
        }
    }

    public record AcceptedInviteDto(String username) {
    }

    /** {@code POST /api/admin/access/{accountId}/password-link}: shown once, only the hash is stored. */
    public record PasswordLinkDto(String url, Instant expiresAt) {

        @Override
        public String toString() {
            return "PasswordLinkDto[url=***, expiresAt=" + expiresAt + "]";
        }
    }

    /** {@code GET /api/internal/teachers/{id}}: the teacher and the link to the account ({@code accountId}). */
    public record InternalTeacherDto(UUID id, String lastName, String firstName, String middleName, String shortName,
                                     String displayName, String cycleCommission, boolean active, UUID accountId,
                                     boolean linked) {
    }
}
