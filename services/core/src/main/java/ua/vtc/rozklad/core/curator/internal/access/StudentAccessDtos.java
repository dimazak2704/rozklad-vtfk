package ua.vtc.rozklad.core.curator.internal.access;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.identity.AccountProvisioning.AccountState;

/** DTOs of the curator's access panel (C-08, lane 3-3b). */
public final class StudentAccessDtos {

    private StudentAccessDtos() {
    }

    /**
     * How far a student is on the way into the cabinet.
     * <ul>
     *   <li>{@code CONNECTED}: signed in at least once;</li>
     *   <li>{@code INVITED}: may sign in (a Google account was granted or an open claim code waits) but has not
     *       yet;</li>
     *   <li>{@code NO_ACCESS}: cannot sign in yet (no account, no open code);</li>
     *   <li>{@code DISABLED}: the account is switched off.</li>
     * </ul>
     */
    public enum AccessStage { CONNECTED, INVITED, NO_ACCESS, DISABLED }

    /** Core's own view of the student's latest claim code (USED is known to auth only and is not asked here). */
    public enum ClaimState { OPEN, EXPIRED, REVOKED }

    /**
     * Whether Telegram is part of the answer: {@code OFF} (the bot is off in this instance), {@code UNAVAILABLE}
     * (notification did not answer; nobody is marked), {@code CHECKED}.
     */
    public enum TelegramState { OFF, UNAVAILABLE, CHECKED }

    /** {@code GET /api/me/curator/groups/{groupId}/students/access}. */
    public record GroupAccessDto(GroupRefDto group, LocalDate asOf, CountsDto counts, TelegramState telegram,
                                 List<StudentAccessDto> students) {
    }

    public record GroupRefDto(UUID id, String code) {
    }

    /**
     * Totals of the roster today.
     *
     * @param telegram students with an own Telegram chat; 0 unless {@link TelegramState#CHECKED}
     */
    public record CountsDto(int total, int connected, int invited, int noAccess, int disabled, int telegram) {
    }

    /**
     * One student of the roster.
     *
     * @param hasEmail the contingent has the student's e-mail (the admin can grant a Google account by it)
     * @param claim    the latest claim code; {@code null} when none was ever issued
     * @param telegram the student has an own Telegram chat; {@code null} unless {@link TelegramState#CHECKED}
     */
    public record StudentAccessDto(StudentDto student, AccessStage stage, AccountState account, boolean hasEmail,
                                   ClaimDto claim, Boolean telegram) {
    }

    public record StudentDto(UUID id, String shortName, String fullName) {
    }

    /** The latest claim code without the code itself (only its hash is stored). */
    public record ClaimDto(ClaimState state, Instant expiresAt, Instant createdAt) {
    }
}
