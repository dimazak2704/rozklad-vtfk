package ua.vtc.rozklad.core.journal.internal;

import static ua.vtc.rozklad.core.journal.internal.NativeValues.bool;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.instant;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.number;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.text;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.uuid;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import jakarta.persistence.Tuple;
import java.time.Clock;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.journal.AuditOp;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.JournalEntryRepository;
import ua.vtc.rozklad.core.journal.JournalGradeScales;
import ua.vtc.rozklad.core.journal.JournalStructureChanged;
import ua.vtc.rozklad.core.journal.RatingConversion;
import ua.vtc.rozklad.core.journal.internal.GradebookAccess.EffectiveScale;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradeScaleDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradeScaleRequest;
import ua.vtc.rozklad.core.journal.internal.JournalSettingsDtos.DisciplineGradeScaleDto;
import ua.vtc.rozklad.core.journal.internal.JournalSettingsDtos.DisciplineGradeScaleRequest;
import ua.vtc.rozklad.core.journal.internal.JournalSettingsDtos.JournalSettingsDto;
import ua.vtc.rozklad.core.journal.internal.JournalSettingsDtos.JournalSettingsRequest;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.NotFoundException;

/**
 * Grade scales (OWNER-FEEDBACK D-F1) and the journal's college settings. A gradebook's scale is its own, otherwise
 * its discipline's default, otherwise the college's. Changing a default never moves grades into another scale:
 * the gradebooks that inherited the old scale and already hold grades keep it as their own («pinned»), under the
 * gradebook locks the cell batches take ({@link JournalAccess#lockForCells}). The owner sets a gradebook's own scale
 * while it holds no grades; ADMIN at any time with a reason, as long as every grade fits the new scale. No scale
 * above the system's upper bound ({@code app.journal.grade-max}) may be used. Also the read API of scales and of
 * the rating's conversion table for other modules ({@link JournalGradeScales}).
 */
@Service
@Transactional(readOnly = true)
public class GradeScaleService implements JournalGradeScales {

    static final UUID SETTING_ID = UUID.fromString("b2000000-0000-4000-8000-000000000001");
    static final String LOCKED = "У журналі вже є оцінки: шкалу змінює адміністратор із зазначенням причини.";

    private static final Logger log = LoggerFactory.getLogger(GradeScaleService.class);

    private static final String SETTING = """
            SELECT default_grade_scale AS scale, rating_conversion::text AS conversion,
                   teachers_see_group_journals AS group_view, version AS version, updated_at AS updated_at,
                   updated_by AS updated_by
            FROM journal_setting WHERE id = :id
            """;

    private static final String SCALES_OF = """
            SELECT g.id AS id, g.grade_scale AS own_scale, ds.grade_scale AS discipline_scale,
                   js.default_grade_scale AS college_scale
            FROM gradebook g
                     LEFT JOIN discipline_grade_scale ds ON ds.discipline_id = g.discipline_id
                     LEFT JOIN journal_setting js ON true
            WHERE g.id IN (:ids)
            """;

    /** Gradebooks that follow the college default: no own scale, no discipline default. */
    private static final String FOLLOW_COLLEGE = """
            g.grade_scale IS NULL
            AND NOT EXISTS (SELECT 1 FROM discipline_grade_scale ds WHERE ds.discipline_id = g.discipline_id)
            """;

    /** Gradebooks of the discipline that follow its default. */
    private static final String FOLLOW_DISCIPLINE = "g.grade_scale IS NULL AND g.discipline_id = :disciplineId";

    private static final String WITH_GRADES = """
            EXISTS (SELECT 1 FROM journal_entry e WHERE e.gradebook_id = g.id AND e.grade IS NOT NULL)
            """;

    private final EntityManager entityManager;
    private final JournalAccess journalAccess;
    private final JournalEntryRepository entries;
    private final JournalAudit audit;
    private final JournalEvents events;
    private final JournalProperties properties;
    private final CatalogQueries catalog;
    private final JsonMapper json;
    private final Clock clock;

    @SuppressWarnings("java:S107") // шкала зачіпає доступ, клітинки, аудит, події й довідник дисциплін
    GradeScaleService(EntityManager entityManager, JournalAccess journalAccess, JournalEntryRepository entries,
                      JournalAudit audit, JournalEvents events, JournalProperties properties,
                      CatalogQueries catalog, JsonMapper json, Clock clock) {
        this.entityManager = entityManager;
        this.journalAccess = journalAccess;
        this.entries = entries;
        this.audit = audit;
        this.events = events;
        this.properties = properties;
        this.catalog = catalog;
        this.json = json;
        this.clock = clock;
    }

    // ---- read API (JournalGradeScales) ----

    @Override
    public GradeScale collegeDefault() {
        return GradeScale.valueOf(text(setting().get("scale")));
    }

    @Override
    public Map<UUID, GradeScale> scalesOf(Collection<UUID> gradebookIds) {
        Objects.requireNonNull(gradebookIds, "gradebookIds");
        if (gradebookIds.isEmpty()) {
            return Map.of();
        }
        Map<UUID, GradeScale> scales = new HashMap<>();
        for (Tuple row : rows(entityManager.createNativeQuery(SCALES_OF, Tuple.class)
                .setParameter("ids", Set.copyOf(gradebookIds)))) {
            scales.put(uuid(row.get("id")), EffectiveScale.of(text(row.get("own_scale")),
                    text(row.get("discipline_scale")), text(row.get("college_scale"))).scale());
        }
        return Map.copyOf(scales);
    }

    @Override
    public RatingConversion ratingConversion() {
        return json.readValue(text(setting().get("conversion")), RatingConversion.class);
    }

    // ---- college settings ----

    /** {@code GET /api/admin/journal/settings}. */
    public JournalSettingsDto settings() {
        return settingsDto(setting(), null);
    }

    /**
     * {@code PUT /api/admin/journal/settings}: the whole settings with {@code version} (409 when stale). A new
     * default scale pins the gradebooks with grades that followed the old one.
     */
    @Transactional
    public JournalSettingsDto updateSettings(JournalSettingsRequest request) {
        Tuple current = lockSetting();
        if (number(current.get("version")) != request.version()) {
            throw new ObjectOptimisticLockingFailureException("journal_setting", SETTING_ID);
        }
        FieldErrors errors = new FieldErrors();
        requireAllowed(request.defaultGradeScale(), "defaultGradeScale", errors);
        request.ratingConversion().problems().forEach(problem -> errors.add("ratingConversion", problem));
        errors.throwIfAny();
        GradeScale old = GradeScale.valueOf(text(current.get("scale")));
        int pinned = 0;
        if (old != request.defaultGradeScale()) {
            pinned = pin(FOLLOW_COLLEGE, Map.of(), old);
        }
        entityManager.createNativeQuery("""
                        UPDATE journal_setting SET default_grade_scale = :scale,
                            rating_conversion = CAST(:conversion AS jsonb),
                            teachers_see_group_journals = :groupView, updated_by = :actor, updated_at = :now,
                            version = version + 1
                        WHERE id = :id""")
                .setParameter("scale", request.defaultGradeScale().name())
                .setParameter("conversion", json.writeValueAsString(request.ratingConversion()))
                .setParameter("groupView", request.teachersSeeGroupJournals())
                .setParameter("actor", GradebookAccess.ADMIN_ACTOR)
                .setParameter("now", clock.instant())
                .setParameter("id", SETTING_ID)
                .executeUpdate();
        log.info("Journal settings: scale {} -> {}, {} gradebooks kept their scale, group view {}", old,
                request.defaultGradeScale(), pinned, request.teachersSeeGroupJournals());
        return settingsDto(setting(), pinned);
    }

    // ---- discipline defaults ----

    /** {@code GET /api/admin/journal/discipline-grade-scales}: the disciplines with a default, by name. */
    public List<DisciplineGradeScaleDto> disciplineScales() {
        List<Tuple> rows = rows(entityManager.createNativeQuery("""
                SELECT discipline_id AS id, grade_scale AS scale, version AS version, updated_at AS updated_at,
                       updated_by AS updated_by
                FROM discipline_grade_scale""", Tuple.class));
        Map<UUID, DisciplineRef> refs = catalog.disciplineRefs(rows.stream().map(row -> uuid(row.get("id")))
                .toList());
        return rows.stream()
                .map(row -> disciplineDto(refs.get(uuid(row.get("id"))), row, null))
                .filter(dto -> dto.discipline() != null)
                .sorted(Comparator.comparing(dto -> dto.discipline().name(), UkrainianOrder.NATURAL))
                .toList();
    }

    /**
     * {@code PUT /api/admin/journal/discipline-grade-scales/{disciplineId}}: sets or removes the default.
     * {@code version} is the stored row's ({@code null}: none yet); a mismatch is 409. Gradebooks with grades that
     * followed the old effective scale keep it.
     *
     * @return the stored default; {@code gradeScale} null when it was removed
     */
    @Transactional
    public DisciplineGradeScaleDto updateDisciplineScale(UUID disciplineId, DisciplineGradeScaleRequest request) {
        DisciplineRef discipline = catalog.discipline(disciplineId)
                .orElseThrow(() -> NotFoundException.of("Дисципліна", disciplineId));
        List<Tuple> stored = rows(entityManager.createNativeQuery("""
                        SELECT grade_scale AS scale, version AS version FROM discipline_grade_scale
                        WHERE discipline_id = :id FOR UPDATE""", Tuple.class)
                .setParameter("id", disciplineId));
        Long storedVersion = stored.isEmpty() ? null : number(stored.getFirst().get("version"));
        if (!Objects.equals(storedVersion, request.version())) {
            throw new ObjectOptimisticLockingFailureException("discipline_grade_scale", disciplineId);
        }
        if (request.gradeScale() != null) {
            FieldErrors errors = new FieldErrors();
            requireAllowed(request.gradeScale(), "gradeScale", errors);
            errors.throwIfAny();
        }
        GradeScale college = GradeScale.valueOf(text(lockSetting().get("scale")));
        GradeScale oldEffective = stored.isEmpty() ? college : GradeScale.valueOf(text(stored.getFirst()
                .get("scale")));
        GradeScale newEffective = request.gradeScale() == null ? college : request.gradeScale();
        int pinned = oldEffective == newEffective ? 0
                : pin(FOLLOW_DISCIPLINE, Map.of("disciplineId", disciplineId), oldEffective);
        if (request.gradeScale() == null) {
            entityManager.createNativeQuery("DELETE FROM discipline_grade_scale WHERE discipline_id = :id")
                    .setParameter("id", disciplineId).executeUpdate();
            return new DisciplineGradeScaleDto(discipline, null, 0, clock.instant(), GradebookAccess.ADMIN_ACTOR,
                    pinned);
        }
        entityManager.createNativeQuery("""
                        INSERT INTO discipline_grade_scale (discipline_id, grade_scale, updated_by, created_at,
                                                            updated_at, version)
                        VALUES (:id, :scale, :actor, :now, :now, 0)
                        ON CONFLICT (discipline_id) DO UPDATE SET grade_scale = excluded.grade_scale,
                            updated_by = excluded.updated_by, updated_at = excluded.updated_at,
                            version = discipline_grade_scale.version + 1""")
                .setParameter("id", disciplineId)
                .setParameter("scale", request.gradeScale().name())
                .setParameter("actor", GradebookAccess.ADMIN_ACTOR)
                .setParameter("now", clock.instant())
                .executeUpdate();
        Tuple row = rows(entityManager.createNativeQuery("""
                        SELECT grade_scale AS scale, version AS version, updated_at AS updated_at,
                               updated_by AS updated_by
                        FROM discipline_grade_scale WHERE discipline_id = :id""", Tuple.class)
                .setParameter("id", disciplineId)).getFirst();
        return disciplineDto(discipline, row, pinned);
    }

    // ---- a gradebook's own scale ----

    /**
     * {@code PUT /api/me/journal/gradebooks/{id}/grade-scale}: the owner while the gradebook has no grades, ADMIN
     * with a reason; {@code gradeScale} null inherits the defaults again. Every grade must fit the new scale.
     */
    @Transactional
    public GradeScaleDto updateGradebookScale(UUID gradebookId, GradeScaleRequest request) {
        GradebookAccess access = journalAccess.resolveForManagement(gradebookId);
        String reason = EntryBatchService.requireReason(access, request.reason());
        EffectiveScale before = journalAccess.lockForCells(gradebookId);
        Tuple inherited = rows(entityManager.createNativeQuery("""
                        SELECT (SELECT ds.grade_scale FROM discipline_grade_scale ds
                                WHERE ds.discipline_id = g.discipline_id) AS discipline_scale,
                               (SELECT js.default_grade_scale FROM journal_setting js) AS college_scale,
                               g.version AS version
                        FROM gradebook g WHERE g.id = :id""", Tuple.class)
                .setParameter("id", gradebookId)).getFirst();
        if (number(inherited.get("version")) != request.version()) {
            throw new ObjectOptimisticLockingFailureException("gradebook", gradebookId);
        }
        EffectiveScale after = EffectiveScale.of(request.gradeScale() == null ? null : request.gradeScale().name(),
                text(inherited.get("discipline_scale")), text(inherited.get("college_scale")));
        if (!properties.allows(after.scale())) {
            throw notAllowed(after.scale());
        }
        boolean hasGrades = entries.existsByGradebookIdAndGradeIsNotNull(gradebookId);
        if (hasGrades && after.scale() != before.scale()) {
            if (access.role() != GradebookRole.ADMIN) {
                throw new BusinessRuleException(JournalProblems.SCALE_LOCKED, LOCKED);
            }
            long outside = entries.countGradesOutside(gradebookId, after.scale().min(), after.scale().max());
            if (outside > 0) {
                throw new BusinessRuleException(JournalProblems.GRADES_OUT_OF_NEW_SCALE,
                        "Оцінок поза шкалою %d–%d: %d. Спершу виправте їх.".formatted(after.scale().min(),
                                after.scale().max(), outside),
                        Map.of("outside", outside));
            }
        }
        Object[] updated = (Object[]) entityManager.createNativeQuery("""
                        UPDATE gradebook SET grade_scale = :scale, version = version + 1, revision = revision + 1
                        WHERE id = :id RETURNING version, revision""")
                .setParameter("scale", request.gradeScale() == null ? null : request.gradeScale().name())
                .setParameter("id", gradebookId)
                .getSingleResult();
        audit.write(gradebookId, AuditOp.CONFIG, access.actor(), access.accountId(), row -> row
                .change(scaleSnapshot(before), scaleSnapshot(after)).reason(reason));
        if (after.scale() != before.scale()) {
            events.structureChanged(List.of(gradebookId), JournalStructureChanged.Reason.GRADE_SCALE);
        }
        long version = number(updated[0]);
        return new GradeScaleDto(after.scale(), after.scale().min(), after.scale().max(), after.source(),
                hasGrades, changeable(access, hasGrades), version);
    }

    /** The scale of a read: whether the caller may change it now. */
    static GradeScaleDto dto(GradebookAccess access, boolean hasGrades) {
        EffectiveScale scale = access.scale();
        return new GradeScaleDto(scale.scale(), scale.scale().min(), scale.scale().max(), scale.source(), hasGrades,
                changeable(access, hasGrades), access.version());
    }

    private static boolean changeable(GradebookAccess access, boolean hasGrades) {
        return access.role() == GradebookRole.ADMIN || access.role() == GradebookRole.OWNER && !hasGrades;
    }

    /** The scales the system allows ({@code app.journal.grade-max}). */
    List<GradeScale> allowedScales() {
        return Arrays.stream(GradeScale.values()).filter(properties::allows).toList();
    }

    /**
     * Gives the gradebooks matching {@code follows} that hold grades the scale they followed, after locking every
     * matching gradebook (in id order, as the cell batches lock one), so no batch writes a grade in between.
     * Publishes {@code GRADE_SCALE} for the ones whose scale changes now.
     *
     * @return how many gradebooks were pinned
     */
    private int pin(String follows, Map<String, Object> parameters, GradeScale old) {
        Query lock = entityManager.createNativeQuery(
                "SELECT g.id FROM gradebook g WHERE " + follows + " ORDER BY g.id FOR UPDATE");
        parameters.forEach(lock::setParameter);
        Set<UUID> following = new HashSet<>();
        for (Object id : lock.getResultList()) {
            following.add(uuid(id));
        }
        if (following.isEmpty()) {
            return 0;
        }
        Query update = entityManager.createNativeQuery("UPDATE gradebook g SET grade_scale = :old, "
                + "version = version + 1, revision = revision + 1 WHERE " + follows + " AND " + WITH_GRADES
                + " RETURNING g.id");
        parameters.forEach(update::setParameter);
        update.setParameter("old", old.name());
        List<UUID> pinned = new ArrayList<>();
        for (Object id : update.getResultList()) {
            pinned.add(uuid(id));
        }
        following.removeAll(pinned);
        events.structureChanged(following, JournalStructureChanged.Reason.GRADE_SCALE);
        return pinned.size();
    }

    private void requireAllowed(GradeScale scale, String field, FieldErrors errors) {
        if (!properties.allows(scale)) {
            errors.add(field, notAllowedDetail(scale));
        }
    }

    private BusinessRuleException notAllowed(GradeScale scale) {
        return new BusinessRuleException(JournalProblems.SCALE_NOT_ALLOWED, notAllowedDetail(scale));
    }

    private String notAllowedDetail(GradeScale scale) {
        return "Шкала до %d балів недоступна: найвища оцінка в системі — %d.".formatted(scale.max(),
                properties.gradeMax());
    }

    private Tuple setting() {
        return rows(entityManager.createNativeQuery(SETTING, Tuple.class).setParameter("id", SETTING_ID))
                .getFirst();
    }

    private Tuple lockSetting() {
        return rows(entityManager.createNativeQuery(SETTING.strip() + " FOR UPDATE", Tuple.class)
                .setParameter("id", SETTING_ID)).getFirst();
    }

    private JournalSettingsDto settingsDto(Tuple row, Integer pinned) {
        return new JournalSettingsDto(GradeScale.valueOf(text(row.get("scale"))), allowedScales(),
                bool(row.get("group_view")), json.readValue(text(row.get("conversion")), RatingConversion.class),
                number(row.get("version")), instant(row.get("updated_at")), text(row.get("updated_by")), pinned);
    }

    private static DisciplineGradeScaleDto disciplineDto(DisciplineRef discipline, Tuple row, Integer pinned) {
        return new DisciplineGradeScaleDto(discipline, GradeScale.valueOf(text(row.get("scale"))),
                number(row.get("version")), instant(row.get("updated_at")), text(row.get("updated_by")), pinned);
    }

    private static ObjectNode scaleSnapshot(EffectiveScale scale) {
        return JsonNodeFactory.instance.objectNode()
                .put("gradeScale", scale.scale().name())
                .put("source", scale.source().name());
    }

    /** Whether the setting lets teachers of a group read its other gradebooks (D-F2). */
    boolean teachersSeeGroupJournals() {
        return bool(setting().get("group_view"));
    }

    @SuppressWarnings("unchecked")
    private static List<Tuple> rows(Query query) {
        return query.getResultList();
    }
}
