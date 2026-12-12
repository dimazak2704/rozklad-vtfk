package ua.vtc.rozklad.core.rating.web;

import jakarta.validation.Valid;
import java.io.IOException;
import java.time.LocalDate;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.servlet.support.ServletUriComponentsBuilder;
import ua.vtc.rozklad.core.rating.RatingExtraEvidence;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraClaimService;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.ClaimDto;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.MyClaimsDto;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.Saved;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.StudentExtraTypesDto;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraProblems;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraTypeService;
import ua.vtc.rozklad.core.rating.internal.forecast.ForecastDtos.ForecastDto;
import ua.vtc.rozklad.core.rating.internal.forecast.ForecastDtos.SimulationDto;
import ua.vtc.rozklad.core.rating.internal.forecast.ForecastDtos.SimulationRequest;
import ua.vtc.rozklad.core.rating.internal.forecast.ForecastService;

/**
 * {@code /api/student/me/rating/**} (STUDENT, S-08, R-03): «Мій рейтинг» of the signed-in student and their
 * extra-points claims.
 * <pre>
 * GET  /api/student/me/rating?semesterId              → ForecastDto (label «прогноз»)
 * POST /api/student/me/rating/simulate                {semesterId?, grades[{gradebookId, grade}], extraPoints?,
 *      target?} → SimulationDto {forecast, path?}; 400 field errors; 429 RATING_SIMULATION_LIMIT
 * GET  /api/student/me/rating/extra-types             → {claimWindowDays, types[]} (active)
 * GET  /api/student/me/rating/claims                  → {items[]}
 * POST /api/student/me/rating/claims                  multipart: typeId, title, achievedOn, evidence? → 201
 *      ClaimDto + ETag; 400 field errors; 413 RATING_EVIDENCE_TOO_LARGE; 422 RATING_EVIDENCE_UNSUPPORTED |
 *      RATING_CLAIM_OUTSIDE_SEMESTER | RATING_CLAIM_DEADLINE_PASSED | RATING_CLAIM_NO_GROUP
 * GET  /api/student/me/rating/claims/{id}/evidence    → the file (own claims only, else 404)
 * </pre>
 * An account not linked to a student is 403 {@code ACCOUNT_NOT_LINKED_TO_STUDENT}.
 */
@RestController
@RequestMapping("/api/student/me/rating")
class StudentRatingController {

    private final ForecastService forecasts;
    private final ExtraClaimService claims;
    private final ExtraTypeService types;

    StudentRatingController(ForecastService forecasts, ExtraClaimService claims, ExtraTypeService types) {
        this.forecasts = forecasts;
        this.claims = claims;
        this.types = types;
    }

    @GetMapping
    ForecastDto forecast(@RequestParam(required = false) UUID semesterId) {
        return forecasts.forecast(semesterId);
    }

    @PostMapping("/simulate")
    SimulationDto simulate(@Valid @RequestBody SimulationRequest request) {
        return forecasts.simulate(request);
    }

    @GetMapping("/extra-types")
    StudentExtraTypesDto extraTypes() {
        return types.active();
    }

    @GetMapping("/claims")
    MyClaimsDto claims() {
        return claims.mine();
    }

    @PostMapping(path = "/claims", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    ResponseEntity<ClaimDto> submit(@RequestParam(required = false) UUID typeId,
                                    @RequestParam(required = false) String title,
                                    @RequestParam(required = false) LocalDate achievedOn,
                                    @RequestPart(name = "evidence", required = false) MultipartFile evidence)
            throws IOException {
        if (evidence != null && evidence.getSize() > RatingExtraEvidence.MAX_BYTES) {
            throw ExtraProblems.evidenceTooLarge();
        }
        byte[] content = evidence == null || evidence.isEmpty() ? null : evidence.getBytes();
        Saved saved = claims.submit(typeId, title, achievedOn, content,
                evidence == null ? null : evidence.getOriginalFilename());
        return ResponseEntity.created(ServletUriComponentsBuilder.fromCurrentRequest().path("/{id}")
                        .buildAndExpand(saved.body().id()).toUri())
                .eTag(saved.etag()).body(saved.body());
    }

    @GetMapping("/claims/{claimId}/evidence")
    ResponseEntity<byte[]> evidence(@PathVariable UUID claimId) {
        return EvidenceResponses.of(claims.myEvidence(claimId));
    }
}
