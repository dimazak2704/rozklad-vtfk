package ua.vtc.rozklad.core.rating.internal.extra;

import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import java.math.BigDecimal;
import java.time.Clock;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.rating.RatingExtraCatalogue;
import ua.vtc.rozklad.core.rating.RatingExtraCatalogueRepository;
import ua.vtc.rozklad.core.rating.RatingExtraType;
import ua.vtc.rozklad.core.rating.RatingExtraTypeRepository;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.ExtraTypeChange;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.ExtraTypeDto;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.ExtraTypesDto;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.ExtraTypesUpdate;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.StudentExtraTypesDto;
import ua.vtc.rozklad.core.shared.error.FieldErrors;

/**
 * The catalogue of achievements that earn extra points (R-03): read by the admin (every type) and the student
 * (active ones), replaced by the admin as a whole list with the catalogue's version (ROADMAP §4.3 rule 2: stale →
 * 409 {@value ExtraProblems#TYPES_CHANGED}). Types are never deleted: one left out of the list becomes inactive, so
 * its claims keep their type. Changing a type's points touches only later claims (a claim copies its points).
 */
@Service
@Transactional(readOnly = true)
public class ExtraTypeService {

    static final BigDecimal MAX_POINTS = new BigDecimal("100");
    static final int MAX_WINDOW_DAYS = 180;

    private static final Logger log = LoggerFactory.getLogger(ExtraTypeService.class);

    private final RatingExtraCatalogueRepository catalogues;
    private final RatingExtraTypeRepository types;
    private final EntityManager entityManager;
    private final Clock clock;

    ExtraTypeService(RatingExtraCatalogueRepository catalogues, RatingExtraTypeRepository types,
                     EntityManager entityManager, Clock clock) {
        this.catalogues = catalogues;
        this.types = types;
        this.entityManager = entityManager;
        this.clock = clock;
    }

    /** {@code GET /api/admin/rating/extra-types}: two statements. */
    public ExtraTypesDto get() {
        return dto(catalogue(), types.findAllByOrderByActiveDescPositionAscNameAsc());
    }

    /** {@code GET /api/student/me/rating/extra-types}: two statements. */
    public StudentExtraTypesDto active() {
        return new StudentExtraTypesDto(catalogue().getClaimWindowDays(),
                types.findByActiveTrueOrderByPositionAscNameAsc().stream().map(ExtraTypeService::dto).toList());
    }

    /** The current claim window. */
    public int claimWindowDays() {
        return catalogue().getClaimWindowDays();
    }

    /** {@code PUT /api/admin/rating/extra-types}. */
    @Transactional
    public ExtraTypesDto update(ExtraTypesUpdate update, String username) {
        RatingExtraCatalogue catalogue = catalogues.findForUpdate(RatingExtraCatalogue.ID)
                .orElseThrow(ExtraTypeService::missing);
        if (catalogue.getVersion() != update.version()) {
            throw ExtraProblems.typesChanged();
        }
        List<RatingExtraType> stored = types.findAll();
        Map<UUID, RatingExtraType> byId = new HashMap<>();
        stored.forEach(type -> byId.put(type.getId(), type));
        validate(update, byId);

        Set<UUID> kept = new HashSet<>();
        int position = 0;
        for (ExtraTypeChange change : update.types()) {
            String name = change.name().strip();
            String description = blankToNull(change.description());
            BigDecimal points = change.points().stripTrailingZeros();
            boolean evidence = change.evidenceRequired() == null || change.evidenceRequired();
            boolean active = change.active() == null || change.active();
            if (change.id() == null) {
                types.save(new RatingExtraType(name, description, points, evidence, active, position));
            } else {
                byId.get(change.id()).change(name, description, points, evidence, active, position);
                kept.add(change.id());
            }
            position++;
        }
        for (RatingExtraType type : stored) {
            if (!kept.contains(type.getId()) && (type.isActive() || type.getPosition() != position)) {
                type.deactivate(position++);
            }
        }
        types.flush();
        catalogue.change(update.claimWindowDays(), username, clock.instant());
        // версія каталогу росте з кожним PUT, навіть коли змінилися лише види, а не сам рядок
        entityManager.lock(catalogue, LockModeType.PESSIMISTIC_FORCE_INCREMENT);
        catalogues.flush();
        log.info("Extra-points catalogue changed by {}: {} types, window {} days", username, update.types().size(),
                update.claimWindowDays());
        return dto(catalogue, types.findAllByOrderByActiveDescPositionAscNameAsc());
    }

    private static void validate(ExtraTypesUpdate update, Map<UUID, RatingExtraType> byId) {
        FieldErrors errors = new FieldErrors();
        if (update.claimWindowDays() < 0 || update.claimWindowDays() > MAX_WINDOW_DAYS) {
            errors.add("claimWindowDays", "Строк подання — від 0 до %d днів після кінця семестру."
                    .formatted(MAX_WINDOW_DAYS));
        }
        Set<UUID> ids = new HashSet<>();
        Set<String> activeNames = new HashSet<>();
        for (int i = 0; i < update.types().size(); i++) {
            ExtraTypeChange change = update.types().get(i);
            String at = "types[" + i + "].";
            if (change.id() != null && (!byId.containsKey(change.id()) || !ids.add(change.id()))) {
                errors.add(at + "id", "Такого виду досягнення немає або його вказано двічі. Оновіть сторінку.");
            }
            String name = change.name() == null ? "" : change.name().strip();
            if (name.isEmpty() || name.length() > RatingExtraType.NAME_MAX) {
                errors.add(at + "name", "Назва — від 1 до %d символів.".formatted(RatingExtraType.NAME_MAX));
            } else if ((change.active() == null || change.active())
                    && !activeNames.add(name.toLowerCase(Locale.ROOT))) {
                errors.add(at + "name", "Активний вид із такою назвою вже є в списку.");
            }
            if (change.description() != null && change.description().strip().length() > RatingExtraType.DESCRIPTION_MAX) {
                errors.add(at + "description", "Опис — не довше %d символів.".formatted(RatingExtraType.DESCRIPTION_MAX));
            }
            BigDecimal points = change.points();
            if (points == null || points.signum() <= 0 || points.compareTo(MAX_POINTS) > 0
                    || points.stripTrailingZeros().scale() > 2) {
                errors.add(at + "points", "Бали — число від 0,01 до 100, не більше двох знаків після коми.");
            }
        }
        errors.throwIfAny();
    }

    private RatingExtraCatalogue catalogue() {
        return catalogues.findById(RatingExtraCatalogue.ID).orElseThrow(ExtraTypeService::missing);
    }

    private static ExtraTypesDto dto(RatingExtraCatalogue catalogue, List<RatingExtraType> all) {
        return new ExtraTypesDto(catalogue.getVersion(), catalogue.getClaimWindowDays(),
                new ArrayList<>(all.stream().map(ExtraTypeService::dto).toList()), catalogue.getUpdatedAt(),
                catalogue.getUpdatedBy());
    }

    static ExtraTypeDto dto(RatingExtraType type) {
        return new ExtraTypeDto(type.getId(), type.getName(), type.getDescription(),
                plain(type.getPoints()), type.isEvidenceRequired(), type.isActive(), type.getPosition());
    }

    static BigDecimal plain(BigDecimal value) {
        BigDecimal stripped = value.stripTrailingZeros();
        return stripped.scale() < 0 ? stripped.setScale(0) : stripped;
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.strip();
    }

    private static IllegalStateException missing() {
        return new IllegalStateException("rating_extra_catalogue has no row: migration V2_303 did not run");
    }
}
