package ua.vtc.rozklad.core.journal.internal;

import jakarta.validation.constraints.NotNull;
import java.time.Instant;
import java.util.List;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.RatingConversion;

/** DTOs of the journal's college settings ({@code /api/admin/journal/settings}, discipline scales). */
public final class JournalSettingsDtos {

    private JournalSettingsDtos() {
    }

    /**
     * The journal settings of the college: the default grade scale (D-F1), whether teachers of a group read the
     * group's other gradebooks (D-F2), the rating's conversion table to five points. {@code allowedScales}: the
     * scales under the system's upper bound ({@code app.journal.grade-max}). {@code pinnedGradebooks} (PUT only):
     * gradebooks with grades that kept their former scale.
     */
    public record JournalSettingsDto(GradeScale defaultGradeScale, List<GradeScale> allowedScales,
                                     boolean teachersSeeGroupJournals, RatingConversion ratingConversion,
                                     long version, Instant updatedAt, String updatedBy, Integer pinnedGradebooks) {
    }

    /** The whole settings (a config PUT carries {@code version}, ROADMAP §4.3.2). */
    public record JournalSettingsRequest(
            @NotNull(message = "Вкажіть типову шкалу.") GradeScale defaultGradeScale,
            @NotNull(message = "Вкажіть, чи бачать викладачі інші журнали групи.") Boolean teachersSeeGroupJournals,
            @NotNull(message = "Вкажіть таблицю переведення для рейтингу.") RatingConversion ratingConversion,
            @NotNull(message = "Вкажіть версію налаштувань.") Long version) {
    }

    /** A discipline's default scale; {@code pinnedGradebooks} as above (PUT only). */
    public record DisciplineGradeScaleDto(DisciplineRef discipline, GradeScale gradeScale, long version,
                                          Instant updatedAt, String updatedBy, Integer pinnedGradebooks) {
    }

    /**
     * Sets ({@code gradeScale}) or removes ({@code null}) a discipline's default. {@code version}: the stored row's
     * ({@code null}: none stored yet).
     */
    public record DisciplineGradeScaleRequest(GradeScale gradeScale, Long version) {
    }
}
