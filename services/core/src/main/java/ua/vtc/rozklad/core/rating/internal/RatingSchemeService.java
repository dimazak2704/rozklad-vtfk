package ua.vtc.rozklad.core.rating.internal;

import java.time.Clock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.JournalGradeScales;
import ua.vtc.rozklad.core.rating.RatingScheme;
import ua.vtc.rozklad.core.rating.RatingSchemeSetting;
import ua.vtc.rozklad.core.rating.RatingSchemeSettingRepository;
import ua.vtc.rozklad.core.rating.internal.RatingDtos.SchemeDto;
import ua.vtc.rozklad.core.rating.internal.RatingDtos.SchemeUpdate;

/**
 * The college's rating formula (R-01): read, and replaced as a whole with optimistic locking (409
 * {@code RATING_SCHEME_CHANGED}); a formula that breaks a rule (the academic part below 90% of the total, …) is 400
 * with field errors. The read shows the journal's conversion table, which the formula applies first.
 */
@Service
@Transactional(readOnly = true)
public class RatingSchemeService {

    private static final Logger log = LoggerFactory.getLogger(RatingSchemeService.class);

    private final RatingSchemeSettingRepository settings;
    private final JournalGradeScales scales;
    private final JsonMapper json;
    private final Clock clock;

    RatingSchemeService(RatingSchemeSettingRepository settings, JournalGradeScales scales, JsonMapper json,
                        Clock clock) {
        this.settings = settings;
        this.scales = scales;
        this.json = json;
        this.clock = clock;
    }

    /** {@code GET /api/admin/rating/scheme}. */
    public SchemeDto get() {
        return dto(stored());
    }

    /** The current formula. */
    public RatingScheme scheme() {
        return parse(stored());
    }

    /** {@code PUT /api/admin/rating/scheme}. */
    @Transactional
    public SchemeDto update(SchemeUpdate update, String username) {
        RatingProblems.throwIfInvalid(update.scheme());
        RatingSchemeSetting setting = settings.findForUpdate(RatingSchemeSetting.ID)
                .orElseThrow(RatingSchemeService::missing);
        if (setting.getVersion() != update.version()) {
            throw RatingProblems.schemeChanged();
        }
        RatingScheme before = parse(setting);
        setting.change(json.writeValueAsString(update.scheme()), username, clock.instant());
        settings.flush();
        log.info("Rating scheme changed by {}: {} -> {}", username, before, update.scheme());
        return dto(setting);
    }

    private RatingSchemeSetting stored() {
        return settings.findById(RatingSchemeSetting.ID).orElseThrow(RatingSchemeService::missing);
    }

    private RatingScheme parse(RatingSchemeSetting setting) {
        return json.readValue(setting.getConfig(), RatingScheme.class);
    }

    private SchemeDto dto(RatingSchemeSetting setting) {
        return new SchemeDto(parse(setting), scales.ratingConversion(), GradeScale.FIVE.max(), setting.getVersion(),
                setting.getUpdatedAt(), setting.getUpdatedBy());
    }

    private static IllegalStateException missing() {
        return new IllegalStateException("rating_scheme has no row: migration V2_300 did not run");
    }
}
