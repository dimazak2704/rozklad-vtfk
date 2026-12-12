package ua.vtc.rozklad.core.rating.internal.extra;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.rating.ClaimStatus;

/** Bodies of the extra-points endpoints (R-03): the catalogue, claims and decisions. */
public final class ExtraDtos {

    private ExtraDtos() {
    }

    /**
     * {@code GET/PUT /api/admin/rating/extra-types}: the whole catalogue with its version.
     *
     * @param claimWindowDays days after a semester's last day while claims for it are accepted
     * @param types           active types first (by position), then the inactive ones
     */
    public record ExtraTypesDto(long version, int claimWindowDays, List<ExtraTypeDto> types, Instant updatedAt,
                                String updatedBy) {
    }

    /** {@code GET /api/student/me/rating/extra-types}: active types for the claim wizard. */
    public record StudentExtraTypesDto(int claimWindowDays, List<ExtraTypeDto> types) {
    }

    public record ExtraTypeDto(UUID id, String name, String description, BigDecimal points, boolean evidenceRequired,
                               boolean active, int position) {
    }

    /**
     * {@code PUT /api/admin/rating/extra-types}: the list in its new order with the {@code version} it was read at.
     * A type without {@code id} is new; a stored type missing from the list becomes inactive (claims keep it).
     */
    public record ExtraTypesUpdate(@NotNull Long version, @NotNull Integer claimWindowDays,
                                   @NotNull @Size(max = 100) List<@NotNull @Valid ExtraTypeChange> types) {
    }

    /**
     * @param points           above 0, at most 100, two decimals
     * @param evidenceRequired a claim of this type needs a photo or PDF ({@code true} when absent)
     * @param active           {@code true} when absent
     */
    public record ExtraTypeChange(UUID id, String name, String description, BigDecimal points,
                                  Boolean evidenceRequired, Boolean active) {
    }

    /**
     * A claim. {@code student} is filled only in the curator's queue (the student's own list leaves it out).
     *
     * @param evidence what was attached; {@code null} without a file
     */
    public record ClaimDto(UUID id, ClaimStatus status, TypeView type, BigDecimal points, String title,
                           LocalDate achievedOn, SemesterView semester, GroupRef group, StudentView student,
                           EvidenceDto evidence, String decisionNote, String decidedBy, Instant decidedAt,
                           Instant createdAt, long version) {
    }

    /** {@code GET /api/student/me/rating/claims}. */
    public record MyClaimsDto(List<ClaimDto> items) {
    }

    /**
     * {@code GET /api/me/curator/claims}.
     *
     * @param pending claims waiting for a decision among {@code items}
     */
    public record ClaimQueueDto(List<ClaimDto> items, int pending) {
    }

    /** Approve: an optional comment; reject: the reason (required). At most 500 characters. */
    public record DecisionRequest(@Size(max = 500) String note) {
    }

    public record TypeView(UUID id, String name) {
    }

    public record SemesterView(UUID id, String name) {
    }

    public record StudentView(UUID id, String fullName, String shortName) {
    }

    public record EvidenceDto(String contentType, String fileName, int sizeBytes) {
    }

    /** A stored claim with its ETag. */
    public record Saved(String etag, ClaimDto body) {
    }

    /** The evidence file for a download. */
    public record EvidenceFile(String contentType, String fileName, byte[] content) {
    }
}
