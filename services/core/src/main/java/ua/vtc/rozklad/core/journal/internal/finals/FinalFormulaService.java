package ua.vtc.rozklad.core.journal.internal.finals;

import jakarta.persistence.EntityManager;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.identity.CurrentUserService;
import ua.vtc.rozklad.core.journal.AuditOp;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumnRepository;
import ua.vtc.rozklad.core.journal.JournalStructureChanged;
import ua.vtc.rozklad.core.journal.internal.GradebookAccess;
import ua.vtc.rozklad.core.journal.internal.JournalAccess;
import ua.vtc.rozklad.core.journal.internal.JournalAudit;
import ua.vtc.rozklad.core.journal.internal.JournalEvents;
import ua.vtc.rozklad.core.journal.internal.JournalProblems;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalFormulaDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalFormulaRequest;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.KpWeightDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsStore.BookRow;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.time.TimeConfig;

/**
 * The final formula (lane 3-1a, J-03, DEC-24): the college's default ({@code /api/admin/journal/final-formula}, ADMIN)
 * and a gradebook's own ({@code /api/me/journal/gradebooks/{id}/final-formula}, the owner or ADMIN with a reason).
 * Both PUTs carry {@code version} (stale → 409): the college row's, or the gradebook's version for its own formula.
 * A closed statement's formula is locked (409 {@code FINALS_LOCKED}). A change of the college's formula changes the
 * finals of every open gradebook that inherits it: they are told ({@code JournalStructureChanged(FINALS)}) and
 * their ETag stamp follows the formula's version.
 */
@Service
@Transactional(readOnly = true)
public class FinalFormulaService {

    static final int KP_MAX = 20;
    static final BigDecimal WEIGHT_MAX = new BigDecimal("100");
    static final int DECIMALS_MAX = 3;
    static final String PRESET_REQUIRED = "Оберіть, як рахувати підсумкову.";
    static final String ROUNDING_REQUIRED = "Оберіть округлення.";
    static final String EXAM_WEIGHT_RANGE = "Вага іспиту — число більше 0 і не більше 1, до трьох знаків після коми.";
    static final String WEIGHTS_REQUIRED = "Для зваженого середнього вкажіть вагу хоча б одного КП.";
    static final String WEIGHTS_NOT_USED = "Ваги КП задають лише для зваженого середнього.";
    static final String KP_NUMBER_RANGE = "Номер КП — від 1 до " + KP_MAX + ".";
    static final String KP_DUPLICATE = "Вага цього КП вже вказана.";
    static final String WEIGHT_RANGE = "Вага КП — число більше 0 і не більше 100, до трьох знаків після коми.";
    static final String CONTROL_ONLY_GRADEBOOK = "Форму контролю задають лише для журналу.";
    static final String INHERIT_ONLY_GRADEBOOK = "Формулу коледжу не можна успадкувати.";

    /** Open gradebooks of semesters that have not ended and follow the college's formula. */
    private static final String INHERITING = """
            SELECT g.id FROM gradebook g JOIN semester s ON s.id = g.semester_id
            WHERE g.closed_at IS NULL AND s.ends_on >= :today
              AND NOT EXISTS (SELECT 1 FROM final_formula f WHERE f.gradebook_id = g.id)
            """;

    private final JournalAccess journalAccess;
    private final FinalsStore store;
    private final JournalColumnRepository columns;
    private final JournalAudit audit;
    private final JournalEvents events;
    private final CurrentUserService currentUser;
    private final EntityManager entityManager;
    private final JsonMapper json;
    private final Clock clock;

    @SuppressWarnings("java:S107") // формула пише журнал, аудит і події
    FinalFormulaService(JournalAccess journalAccess, FinalsStore store, JournalColumnRepository columns,
                        JournalAudit audit, JournalEvents events, CurrentUserService currentUser,
                        EntityManager entityManager, JsonMapper json, Clock clock) {
        this.journalAccess = journalAccess;
        this.store = store;
        this.columns = columns;
        this.audit = audit;
        this.events = events;
        this.currentUser = currentUser;
        this.entityManager = entityManager;
        this.json = json;
        this.clock = clock;
    }

    // ---- a gradebook ----

    /** {@code GET /api/me/journal/gradebooks/{id}/final-formula}: everyone who reads the whole gradebook. */
    public FinalFormulaDto gradebookFormula(UUID gradebookId) {
        GradebookAccess access = journalAccess.resolve(gradebookId);
        if (access.role() == GradebookRole.SUBSTITUTE) {
            throw JournalProblems.notOwner(FinalsService.SUBSTITUTE_DETAIL);
        }
        return FinalsViews.formula(book(gradebookId));
    }

    /**
     * {@code PUT /api/me/journal/gradebooks/{id}/final-formula}: the owner, or ADMIN with a reason; {@code inherit}
     * drops the own formula.
     *
     * @throws org.springframework.web.ErrorResponseException 409 {@code FINALS_LOCKED} for a closed statement
     * @throws ObjectOptimisticLockingFailureException 409 for a stale version (the gradebook's)
     */
    @Transactional
    public FinalFormulaDto updateGradebook(UUID gradebookId, FinalFormulaRequest request) {
        GradebookAccess access = journalAccess.resolveForManagement(gradebookId);
        String reason = FinalsProblems.reason(access, request.reason());
        journalAccess.lockOpen(gradebookId);
        BookRow book = book(gradebookId);
        if (book.version() != request.version()) {
            throw new ObjectOptimisticLockingFailureException("gradebook", gradebookId);
        }
        ObjectNode before = describe(book.own());
        Instant now = clock.instant();
        if (Boolean.TRUE.equals(request.inherit())) {
            if (book.own() == null) {
                return FinalsViews.formula(book);
            }
            store.deleteOwn(gradebookId);
        } else {
            FinalFormula formula = validate(request, FormulaScope.GRADEBOOK);
            if (book.own() != null && book.own().sameRules(formula)) {
                return FinalsViews.formula(book);
            }
            store.saveOwn(gradebookId, formula, null, access.actor(), now);
        }
        store.bumpVersion(gradebookId);
        journalAccess.bumpRevision(gradebookId);
        BookRow after = book(gradebookId);
        UUID finalColumn = columns.findFirstByGradebookIdAndKind(gradebookId, ColumnKind.SEMESTER_FINAL)
                .map(JournalColumn::getId).orElse(null);
        audit.write(gradebookId, AuditOp.CONFIG, access.actor(), access.accountId(), row -> row
                .cell(finalColumn, null, null)
                .change(before, describe(after.own()))
                .reason(reason));
        events.structureChanged(List.of(gradebookId), JournalStructureChanged.Reason.FINALS);
        return FinalsViews.formula(after);
    }

    // ---- the college ----

    /** {@code GET /api/admin/journal/final-formula}. */
    public FinalFormulaDto collegeFormula() {
        return FinalsViews.college(store.college());
    }

    /**
     * {@code PUT /api/admin/journal/final-formula}: ADMIN.
     *
     * @throws ObjectOptimisticLockingFailureException 409 for a stale version
     */
    @Transactional
    public FinalFormulaDto updateCollege(FinalFormulaRequest request) {
        if (!currentUser.require().isAdmin()) {
            throw JournalProblems.notOwner("Формулу коледжу змінює адміністратор.");
        }
        FinalFormula formula = validate(request, FormulaScope.COLLEGE);
        long version = store.lockCollege().orElse(0L);
        if (version != request.version()) {
            throw new ObjectOptimisticLockingFailureException("journal_final_setting", FinalsStore.COLLEGE_FORMULA_ID);
        }
        FinalFormula current = store.college();
        if (current.sameRules(formula)) {
            return FinalsViews.college(current);
        }
        store.updateCollege(formula, GradebookAccess.ADMIN_ACTOR, clock.instant());
        @SuppressWarnings("unchecked")
        List<Object> inheriting = entityManager.createNativeQuery(INHERITING)
                .setParameter("today", clock.instant().atZone(TimeConfig.KYIV).toLocalDate())
                .getResultList();
        events.structureChanged(inheriting.stream().map(id -> (UUID) id).toList(),
                JournalStructureChanged.Reason.FINALS);
        return FinalsViews.college(store.college());
    }

    // ---- rules ----

    /** The request as a formula, every problem at once (400). */
    static FinalFormula validate(FinalFormulaRequest request, FormulaScope scope) {
        FieldErrors errors = new FieldErrors();
        if (request.preset() == null) {
            errors.add("preset", PRESET_REQUIRED);
        }
        if (request.rounding() == null) {
            errors.add("rounding", ROUNDING_REQUIRED);
        }
        BigDecimal examWeight = request.examWeight() == null ? FinalFormula.DEFAULT.examWeight()
                : request.examWeight().stripTrailingZeros();
        if (examWeight.signum() <= 0 || examWeight.compareTo(BigDecimal.ONE) > 0
                || examWeight.scale() > DECIMALS_MAX) {
            errors.add("examWeight", EXAM_WEIGHT_RANGE);
        }
        if (scope == FormulaScope.COLLEGE && request.controlForm() != null) {
            errors.add("controlForm", CONTROL_ONLY_GRADEBOOK);
        }
        if (scope == FormulaScope.COLLEGE && Boolean.TRUE.equals(request.inherit())) {
            errors.add("inherit", INHERIT_ONLY_GRADEBOOK);
        }
        List<KpWeightDto> weights = request.kpWeights() == null ? List.of() : request.kpWeights();
        Map<Integer, BigDecimal> kpWeights = new TreeMap<>();
        if (request.preset() == FinalPreset.KP_WEIGHTED) {
            if (weights.isEmpty()) {
                errors.add("kpWeights", WEIGHTS_REQUIRED);
            }
            Set<Integer> seen = new HashSet<>();
            for (int i = 0; i < weights.size(); i++) {
                KpWeightDto weight = weights.get(i);
                Integer number = weight.number();
                if (number == null || number < 1 || number > KP_MAX) {
                    errors.add("kpWeights[%d].number".formatted(i), KP_NUMBER_RANGE);
                } else if (!seen.add(number)) {
                    errors.add("kpWeights[%d].number".formatted(i), KP_DUPLICATE);
                }
                BigDecimal value = weight.weight() == null ? null : weight.weight().stripTrailingZeros();
                if (value == null || value.signum() <= 0 || value.compareTo(WEIGHT_MAX) > 0
                        || value.scale() > DECIMALS_MAX) {
                    errors.add("kpWeights[%d].weight".formatted(i), WEIGHT_RANGE);
                } else if (number != null) {
                    kpWeights.put(number, value);
                }
            }
        } else if (!weights.isEmpty()) {
            errors.add("kpWeights", WEIGHTS_NOT_USED);
        }
        errors.throwIfAny();
        return new FinalFormula(scope, request.preset(), kpWeights, examWeight, request.rounding(),
                scope == FormulaScope.GRADEBOOK ? request.controlForm() : null, 0, null, null, null);
    }

    private BookRow book(UUID gradebookId) {
        BookRow book = store.books(List.of(gradebookId)).get(gradebookId);
        if (book == null) {
            throw NotFoundException.of("Журнал", gradebookId);
        }
        return book;
    }

    /** The audit's view of an own formula ({@code inherited} when none). */
    private ObjectNode describe(FinalFormula formula) {
        ObjectNode node = json.createObjectNode();
        if (formula == null) {
            return node.put("formula", "INHERITED");
        }
        node.put("preset", formula.preset().name()).put("examWeight", formula.examWeight())
                .put("rounding", formula.rounding().name())
                .put("controlForm", formula.controlForm() == null ? null : formula.controlForm().name());
        ObjectNode weights = node.putObject("kpWeights");
        formula.kpWeights().forEach((number, weight) -> weights.put(String.valueOf(number), weight));
        return node;
    }
}
