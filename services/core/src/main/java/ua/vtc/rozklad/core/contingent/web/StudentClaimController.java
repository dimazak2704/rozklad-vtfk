package ua.vtc.rozklad.core.contingent.web;

import java.time.Instant;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.contingent.StudentClaims.IssuedClaim;
import ua.vtc.rozklad.core.contingent.internal.claim.ClaimCode;
import ua.vtc.rozklad.core.contingent.internal.claim.StudentClaimService;
import ua.vtc.rozklad.core.contingent.internal.claim.StudentClaimService.ClaimStatus;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * Claim codes of a student for the admin (S-02, ROADMAP §5.8; {@code /api/admin/**} is ADMIN only, DEC-21):
 * {@code GET} the slip data and the latest code's state, {@code POST} a new code (201; the code is in this answer
 * only, never cached), {@code DELETE ?version=} revokes the current one (204; 404 none, 409 stale).
 */
@RestController
@RequestMapping("/api/admin/students/{id}/claim-code")
class StudentClaimController {

    private final StudentClaimService claims;

    StudentClaimController(StudentClaimService claims) {
        this.claims = claims;
    }

    @GetMapping
    ResponseEntity<ClaimStatus> status(@PathVariable UUID id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(claims.status(id));
    }

    @PostMapping
    ResponseEntity<IssuedClaimDto> issue(@PathVariable UUID id, CurrentUser user) {
        IssuedClaim issued = claims.issue(id, user.username());
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore())
                .body(IssuedClaimDto.of(issued));
    }

    @DeleteMapping
    ResponseEntity<Void> revoke(@PathVariable UUID id, @RequestParam long version, CurrentUser user) {
        claims.revoke(id, version, user.username());
        return ResponseEntity.noContent().build();
    }

    /** The slip: {@code code} canonical, {@code formattedCode} as printed ({@code 7KD2M-QX4PA}). */
    record IssuedClaimDto(UUID claimId, UUID studentId, String code, String formattedCode, String studentName,
            String groupCode, Instant expiresAt, long version) {

        static IssuedClaimDto of(IssuedClaim issued) {
            return new IssuedClaimDto(issued.claimId(), issued.studentId(), issued.code(),
                    ClaimCode.formatted(issued.code()), issued.studentName(), issued.groupCode(), issued.expiresAt(),
                    issued.version());
        }

        @Override
        public String toString() {
            return "IssuedClaimDto[claimId=" + claimId + ", code=***]";
        }
    }
}
