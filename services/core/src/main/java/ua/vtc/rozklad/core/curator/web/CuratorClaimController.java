package ua.vtc.rozklad.core.curator.web;

import java.time.Instant;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.contingent.StudentClaims.IssuedClaim;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessService;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * Claim codes the curator issues (S-02, DEC-21, lane 3-3b; TEACHER, ADMIN by {@code /api/me/**}):
 * {@code POST /api/me/curator/students/{studentId}/claim-code} — 201 with the slip data, the code in this answer
 * only (never cached; the previous code stops working). A student outside the caller's groups today: 404; already
 * signed in, a staff or a switched-off account: 409 with the contingent's {@code code}; auth down: 503.
 */
@RestController
class CuratorClaimController {

    private final StudentAccessService access;

    CuratorClaimController(StudentAccessService access) {
        this.access = access;
    }

    @PostMapping("/api/me/curator/students/{studentId}/claim-code")
    ResponseEntity<IssuedClaimDto> issue(@PathVariable UUID studentId, CurrentUser user) {
        IssuedClaim issued = access.issueClaim(studentId, user);
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore())
                .body(IssuedClaimDto.of(issued));
    }

    /** The slip, as the admin's: {@code code} canonical, {@code formattedCode} as printed ({@code 7KD2M-QX4PA}). */
    record IssuedClaimDto(UUID claimId, UUID studentId, String code, String formattedCode, String studentName,
                          String groupCode, Instant expiresAt, long version) {

        static IssuedClaimDto of(IssuedClaim issued) {
            return new IssuedClaimDto(issued.claimId(), issued.studentId(), issued.code(), formatted(issued.code()),
                    issued.studentName(), issued.groupCode(), issued.expiresAt(), issued.version());
        }

        static String formatted(String code) {
            return code.length() == 10 ? code.substring(0, 5) + "-" + code.substring(5) : code;
        }

        @Override
        public String toString() {
            return "IssuedClaimDto[claimId=" + claimId + ", code=***]";
        }
    }
}
