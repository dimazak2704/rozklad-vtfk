package ua.vtc.rozklad.core.rating.web;

import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.rating.ClaimStatus;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraClaimService;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.ClaimDto;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.ClaimQueueDto;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.DecisionRequest;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.Saved;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * {@code /api/me/curator/claims/**} (TEACHER, ADMIN; R-03): extra-points claims of the groups the caller curates
 * (every claim for an admin).
 * <pre>
 * GET  /api/me/curator/claims?status=SUBMITTED|APPROVED|REJECTED → {items[], pending}
 * POST /api/me/curator/claims/{id}/approve   If-Match, {note?}   → ClaimDto + ETag
 * POST /api/me/curator/claims/{id}/reject    If-Match, {note}    → ClaimDto + ETag (400 without a reason)
 * GET  /api/me/curator/claims/{id}/evidence                      → the file
 * </pre>
 * A claim of another group is 404; no {@code If-Match} 428, stale 409 {@code RATING_CLAIM_CHANGED}, decided 409
 * {@code RATING_CLAIM_ALREADY_DECIDED}; one's own claim 403 {@code RATING_CLAIM_SELF_DECISION}.
 */
@RestController
@RequestMapping("/api/me/curator/claims")
class CuratorRatingClaimController {

    private final ExtraClaimService claims;

    CuratorRatingClaimController(ExtraClaimService claims) {
        this.claims = claims;
    }

    @GetMapping
    ClaimQueueDto queue(@RequestParam(required = false) ClaimStatus status, CurrentUser user) {
        return claims.queue(status, user);
    }

    @PostMapping("/{claimId}/approve")
    ResponseEntity<ClaimDto> approve(@PathVariable UUID claimId,
                                     @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
                                     @Valid @RequestBody(required = false) DecisionRequest request,
                                     CurrentUser user) {
        return saved(claims.decide(claimId, ifMatch, ClaimStatus.APPROVED, request == null ? null : request.note(),
                user));
    }

    @PostMapping("/{claimId}/reject")
    ResponseEntity<ClaimDto> reject(@PathVariable UUID claimId,
                                    @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
                                    @Valid @RequestBody(required = false) DecisionRequest request,
                                    CurrentUser user) {
        return saved(claims.decide(claimId, ifMatch, ClaimStatus.REJECTED, request == null ? null : request.note(),
                user));
    }

    @GetMapping("/{claimId}/evidence")
    ResponseEntity<byte[]> evidence(@PathVariable UUID claimId, CurrentUser user) {
        return EvidenceResponses.of(claims.reviewEvidence(claimId, user));
    }

    private static ResponseEntity<ClaimDto> saved(Saved saved) {
        return ResponseEntity.ok().eTag(saved.etag()).body(saved.body());
    }
}
