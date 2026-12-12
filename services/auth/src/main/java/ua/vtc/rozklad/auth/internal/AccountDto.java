package ua.vtc.rozklad.auth.internal;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * An account as core sees it (DESIGN §1.3). Never carries a password hash.
 * {@code avatarVersion} is the version of the stored photo ({@code null} without one) and {@code avatarHidden} the
 * owner's hide switch: core signs {@code /auth/avatars/{id}?v=…} only for a photo that is not hidden (ROADMAP §5.5).
 */
public record AccountDto(
        UUID id,
        String username,
        String email,
        String displayName,
        List<String> roles,
        boolean enabled,
        String disabledReason,
        boolean hasPassword,
        boolean demo,
        Google google,
        Instant lastLoginAt,
        Instant createdAt,
        Instant updatedAt,
        Long avatarVersion,
        boolean avatarHidden) {

    public record Google(boolean linked, String email, Instant linkedAt) {
    }
}
