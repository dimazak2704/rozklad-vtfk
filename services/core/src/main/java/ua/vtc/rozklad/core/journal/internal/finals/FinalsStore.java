package ua.vtc.rozklad.core.journal.internal.finals;

import static ua.vtc.rozklad.core.journal.internal.NativeValues.date;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.instant;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.number;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.text;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.uuid;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import jakarta.persistence.Tuple;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.TreeMap;
import java.util.UUID;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.JournalDebts;
import ua.vtc.rozklad.core.journal.JournalFinals.Control;
import ua.vtc.rozklad.core.journal.internal.GradebookAccess;
import ua.vtc.rozklad.core.journal.internal.GradebookAccess.EffectiveScale;
import ua.vtc.rozklad.core.journal.internal.controlperiod.Rounding;
import ua.vtc.rozklad.core.shared.domain.Ids;

/**
 * Rows of {@code final_formula}, {@code journal_final_setting}, {@code journal_debt}, {@code gradebook_close_log}
 * and the closing columns of {@code gradebook} (V2_208, V2_209), with native SQL like the КП store: small values of
 * a gradebook rather than aggregates. Each read is one statement whatever the number of gradebooks; writes run in the caller's transaction,
 * under the gradebook's row lock.
 */
@Component
public class FinalsStore {

    /** The college's formula row of V2_208 ({@code journal_final_setting}). */
    public static final UUID COLLEGE_FORMULA_ID = UUID.fromString("b3000000-0000-4000-8000-000000000001");

    private static final String FORMULA_COLUMNS = """
            %1$s.preset AS %1$s_preset, %1$s.kp_weights::text AS %1$s_weights, %1$s.exam_weight AS %1$s_exam,
            %1$s.rounding AS %1$s_rounding, %1$s.control_form AS %1$s_control, %1$s.version AS %1$s_version,
            %1$s.updated_by AS %1$s_by, %1$s.updated_at AS %1$s_at, %1$s.pinned AS %1$s_pinned""";

    /** The college's formula: no control form and nothing pinned. */
    private static final String COLLEGE_COLUMNS = """
            col.preset AS col_preset, col.kp_weights::text AS col_weights, col.exam_weight AS col_exam,
            col.rounding AS col_rounding, CAST(NULL AS varchar) AS col_control, col.version AS col_version,
            col.updated_by AS col_by, col.updated_at AS col_at, CAST(NULL AS varchar) AS col_pinned""";

    /** The strongest control form of the gradebook's load items: an exam over a credit over none. */
    private static final String LOAD_CONTROL = """
            (SELECT CASE WHEN bool_or(li.control_form = 'EXAM') THEN 'EXAM'
                         WHEN bool_or(li.control_form = 'CREDIT') THEN 'CREDIT' ELSE 'NONE' END
             FROM load_item li WHERE li.semester_id = g.semester_id AND li.group_id = g.group_id
               AND li.discipline_id = g.discipline_id)""";

    private static final String DEBT_JSON = """
            (SELECT json_agg(json_build_object('id', d.id, 'studentId', d.student_id, 'status', d.status,
                        'reason', d.reason, 'gradeAtClose', d.grade_at_close, 'openedAt', d.opened_at,
                        'dueDate', d.due_date, 'attempts', d.attempts, 'lastAttemptGrade', d.last_attempt_grade,
                        'liquidatedGrade', d.liquidated_grade, 'liquidatedOn', d.liquidated_on,
                        'version', d.version) ORDER BY d.opened_at, d.student_id)::text
             FROM journal_debt d WHERE d.gradebook_id = g.id)""";

    /** Everything the finals of gradebooks need besides their columns and cells, debts included, in one statement. */
    private static final String BOOKS = """
            SELECT g.id AS id, g.semester_id AS semester_id, g.group_id AS group_id, g.discipline_id AS discipline_id,
                   s.ends_on AS ends_on, g.closed_at AS closed_at, g.closed_by AS closed_by, g.revision AS revision,
                   g.version AS version, g.grade_scale AS own_scale,
                   (SELECT ds.grade_scale FROM discipline_grade_scale ds WHERE ds.discipline_id = g.discipline_id)
                       AS discipline_scale,
                   (SELECT js.default_grade_scale FROM journal_setting js) AS college_scale,
                   %s AS load_control, %s, %s, %s AS debts
            FROM gradebook g
                     JOIN semester s ON s.id = g.semester_id
                     LEFT JOIN final_formula own ON own.gradebook_id = g.id
                     LEFT JOIN journal_final_setting col ON true
            """.formatted(LOAD_CONTROL, FORMULA_COLUMNS.formatted("own"), COLLEGE_COLUMNS, DEBT_JSON);

    /**
     * What the finals need beyond the gradebook's header (lane 3-1a), as extra columns of
     * {@code JournalAccess.resolveWith}: the load's control form, the own and the college formulas as JSON rows and
     * the debts. {@link #readExtras} reads them, {@link #book} joins them to the header.
     */
    public static final String READ_COLUMNS = """
            %s AS fin_load_control,
                   (SELECT row_to_json(f)::text FROM final_formula f WHERE f.gradebook_id = g.id) AS fin_own,
                   (SELECT row_to_json(c)::text FROM journal_final_setting c) AS fin_college,
                   %s AS fin_debts""".formatted(LOAD_CONTROL, DEBT_JSON);

    private static final String DEBTS = """
            SELECT d.id AS id, d.gradebook_id AS gradebook_id, g.semester_id AS semester_id, g.group_id AS group_id,
                   g.discipline_id AS discipline_id, d.student_id AS student_id, d.status AS status,
                   d.reason AS reason, d.grade_at_close AS grade_at_close, d.opened_at AS opened_at,
                   d.due_date AS due_date, d.attempts AS attempts, d.last_attempt_grade AS last_attempt_grade,
                   d.liquidated_grade AS liquidated_grade, d.liquidated_on AS liquidated_on, d.version AS version,
                   g.grade_scale AS own_scale,
                   (SELECT ds.grade_scale FROM discipline_grade_scale ds WHERE ds.discipline_id = g.discipline_id)
                       AS discipline_scale,
                   (SELECT js.default_grade_scale FROM journal_setting js) AS college_scale,
                   coalesce(f.control_form, %s) AS control
            FROM journal_debt d
                     JOIN gradebook g ON g.id = d.gradebook_id
                     LEFT JOIN final_formula f ON f.gradebook_id = g.id
            """.formatted(LOAD_CONTROL);

    private static final String DEBTS_ORDER = " ORDER BY d.opened_at, d.gradebook_id, d.student_id";

    private final EntityManager entityManager;
    private final JsonMapper json;

    FinalsStore(EntityManager entityManager, JsonMapper json) {
        this.entityManager = entityManager;
        this.json = json;
    }

    // ---- reads ----

    /** The gradebooks by id, in the order of the ids given (one statement; none for an empty list). */
    public Map<UUID, BookRow> books(Collection<UUID> gradebookIds) {
        if (gradebookIds.isEmpty()) {
            return Map.of();
        }
        Map<UUID, BookRow> found = books(entityManager.createNativeQuery(BOOKS + " WHERE g.id IN (:ids)",
                Tuple.class).setParameter("ids", gradebookIds));
        Map<UUID, BookRow> ordered = new LinkedHashMap<>();
        gradebookIds.stream().distinct().filter(found::containsKey).forEach(id -> ordered.put(id, found.get(id)));
        return ordered;
    }

    /** The gradebooks of the groups in the semester, by id in id order (one statement). */
    public Map<UUID, BookRow> booksOf(Collection<UUID> groupIds, UUID semesterId) {
        if (groupIds.isEmpty()) {
            return Map.of();
        }
        return books(entityManager.createNativeQuery(BOOKS
                        + " WHERE g.group_id IN (:groupIds) AND g.semester_id = :semesterId ORDER BY g.id", Tuple.class)
                .setParameter("groupIds", groupIds)
                .setParameter("semesterId", semesterId));
    }

    private Map<UUID, BookRow> books(Query query) {
        @SuppressWarnings("unchecked")
        List<Tuple> rows = query.getResultList();
        Map<UUID, BookRow> found = new LinkedHashMap<>();
        for (Tuple row : rows) {
            UUID id = uuid(row.get("id"));
            found.put(id, new BookRow(id, uuid(row.get("semester_id")), uuid(row.get("group_id")),
                    uuid(row.get("discipline_id")), date(row.get("ends_on")), scale(row),
                    Control.valueOf(text(row.get("load_control"))), formula(row, "own", FormulaScope.GRADEBOOK),
                    Objects.requireNonNullElse(formula(row, "col", FormulaScope.COLLEGE), FinalFormula.DEFAULT),
                    instant(row.get("closed_at")), text(row.get("closed_by")), number(row.get("revision")),
                    number(row.get("version")), debtRows(text(row.get("debts")))));
        }
        return found;
    }

    /** The finals' columns of a row read with {@link #READ_COLUMNS}. */
    public ReadExtras readExtras(Tuple row) {
        return new ReadExtras(Control.valueOf(text(row.get("fin_load_control"))),
                formulaJson(text(row.get("fin_own")), FormulaScope.GRADEBOOK),
                Objects.requireNonNullElse(formulaJson(text(row.get("fin_college")), FormulaScope.COLLEGE),
                        FinalFormula.DEFAULT),
                debtRows(text(row.get("fin_debts"))));
    }

    /** The gradebook's finals' state from its header and the extras read with it. */
    public static BookRow book(GradebookAccess access, ReadExtras extras) {
        return new BookRow(access.gradebookId(), access.semesterId(), access.groupId(), access.discipline().id(),
                access.semesterEnd(), access.scale().scale(), extras.loadControl(), extras.own(), extras.college(),
                access.closedAt(), access.closedBy(), access.revision(), access.version(), extras.debts());
    }

    /** The college's formula (V2_208 inserts it; the defaults of DEC-24 if it were missing). */
    public FinalFormula college() {
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery("SELECT " + COLLEGE_COLUMNS
                        + " FROM journal_final_setting col", Tuple.class)
                .getResultList();
        return rows.isEmpty() ? FinalFormula.DEFAULT : formula(rows.getFirst(), "col", FormulaScope.COLLEGE);
    }

    /** Locks the college's formula row until the end of the transaction: its version, or empty without the row. */
    public Optional<Long> lockCollege() {
        List<?> rows = entityManager.createNativeQuery(
                        "SELECT version FROM journal_final_setting FOR UPDATE")
                .getResultList();
        return rows.isEmpty() ? Optional.empty() : Optional.of(number(rows.getFirst()));
    }

    /** The debts recorded in the group's gradebooks (one statement). */
    public List<JournalDebts.Debt> debtsOfGroup(UUID groupId) {
        return debts(entityManager.createNativeQuery(DEBTS + " WHERE g.group_id = :groupId" + DEBTS_ORDER,
                Tuple.class).setParameter("groupId", groupId));
    }

    /** The debts of the student (one statement). */
    public List<JournalDebts.Debt> debtsOfStudent(UUID studentId) {
        return debts(entityManager.createNativeQuery(DEBTS + " WHERE d.student_id = :studentId" + DEBTS_ORDER,
                Tuple.class).setParameter("studentId", studentId));
    }

    /** One debt, locked until the end of the transaction when {@code lock}. */
    public Optional<JournalDebts.Debt> debt(UUID debtId, boolean lock) {
        if (lock) {
            entityManager.createNativeQuery("SELECT id FROM journal_debt WHERE id = :id FOR UPDATE")
                    .setParameter("id", debtId)
                    .getResultList();
        }
        List<JournalDebts.Debt> found = debts(entityManager.createNativeQuery(DEBTS + " WHERE d.id = :id",
                Tuple.class).setParameter("id", debtId));
        return found.stream().findFirst();
    }

    private List<JournalDebts.Debt> debts(Query query) {
        @SuppressWarnings("unchecked")
        List<Tuple> rows = query.getResultList();
        List<JournalDebts.Debt> found = new ArrayList<>(rows.size());
        for (Tuple row : rows) {
            found.add(new JournalDebts.Debt(uuid(row.get("id")), uuid(row.get("gradebook_id")),
                    uuid(row.get("semester_id")), uuid(row.get("group_id")), uuid(row.get("discipline_id")),
                    uuid(row.get("student_id")), JournalDebts.Status.valueOf(text(row.get("status"))),
                    JournalDebts.Reason.valueOf(text(row.get("reason"))), Control.valueOf(text(row.get("control"))),
                    scale(row), integer(row.get("grade_at_close")), instant(row.get("opened_at")),
                    date(row.get("due_date")), (int) number(row.get("attempts")),
                    integer(row.get("last_attempt_grade")), integer(row.get("liquidated_grade")),
                    date(row.get("liquidated_on")), number(row.get("version"))));
        }
        return found;
    }

    // ---- formulas ----

    /** Writes the college's formula; the caller holds {@link #lockCollege} and checked the version. */
    public void updateCollege(FinalFormula formula, String actor, Instant now) {
        int updated = entityManager.createNativeQuery("""
                        UPDATE journal_final_setting SET preset = :preset, kp_weights = CAST(:weights AS jsonb),
                            exam_weight = :exam, rounding = :rounding, updated_by = :actor, updated_at = :now,
                            version = version + 1
                        """)
                .setParameter("preset", formula.preset().name())
                .setParameter("weights", weights(formula.kpWeights()))
                .setParameter("exam", formula.examWeight())
                .setParameter("rounding", formula.rounding().name())
                .setParameter("actor", actor)
                .setParameter("now", now)
                .executeUpdate();
        if (updated == 0) {
            entityManager.createNativeQuery("""
                            INSERT INTO journal_final_setting (id, preset, kp_weights, exam_weight, rounding,
                                updated_by, created_at, updated_at, version)
                            VALUES (:id, :preset, CAST(:weights AS jsonb), :exam, :rounding, :actor, :now, :now, 0)
                            """)
                    .setParameter("id", COLLEGE_FORMULA_ID)
                    .setParameter("preset", formula.preset().name())
                    .setParameter("weights", weights(formula.kpWeights()))
                    .setParameter("exam", formula.examWeight())
                    .setParameter("rounding", formula.rounding().name())
                    .setParameter("actor", actor)
                    .setParameter("now", now)
                    .executeUpdate();
        }
    }

    /**
     * Writes the gradebook's own formula ({@code pinned}: what a close pinned, {@code null} for a person's edit).
     * The caller holds the gradebook's lock.
     */
    public void saveOwn(UUID gradebookId, FinalFormula formula, String pinned, String actor, Instant now) {
        entityManager.createNativeQuery("""
                        INSERT INTO final_formula (id, gradebook_id, preset, kp_weights, exam_weight, rounding,
                            control_form, pinned, updated_by, created_at, updated_at, version)
                        VALUES (:id, :gradebookId, :preset, CAST(:weights AS jsonb), :exam, :rounding,
                                :control, :pinned, :actor, :now, :now, 0)
                        ON CONFLICT (gradebook_id) DO UPDATE
                            SET preset = excluded.preset, kp_weights = excluded.kp_weights,
                                exam_weight = excluded.exam_weight, rounding = excluded.rounding,
                                control_form = excluded.control_form, pinned = excluded.pinned,
                                updated_by = excluded.updated_by, updated_at = excluded.updated_at,
                                version = final_formula.version + 1
                        """)
                .setParameter("id", Ids.newId())
                .setParameter("gradebookId", gradebookId)
                .setParameter("preset", formula.preset().name())
                .setParameter("weights", weights(formula.kpWeights()))
                .setParameter("exam", formula.examWeight())
                .setParameter("rounding", formula.rounding().name())
                .setParameter("control", formula.controlForm() == null ? null : formula.controlForm().name())
                .setParameter("pinned", pinned)
                .setParameter("actor", actor)
                .setParameter("now", now)
                .executeUpdate();
    }

    /** Removes the gradebook's own formula: it inherits the college's again. */
    public boolean deleteOwn(UUID gradebookId) {
        return entityManager.createNativeQuery("DELETE FROM final_formula WHERE gradebook_id = :id")
                .setParameter("id", gradebookId)
                .executeUpdate() > 0;
    }

    /** Undoes what a close pinned: a copied row goes, a control form written into an own formula is cleared. */
    public void unpin(UUID gradebookId) {
        entityManager.createNativeQuery("DELETE FROM final_formula WHERE gradebook_id = :id AND pinned = 'ROW'")
                .setParameter("id", gradebookId)
                .executeUpdate();
        entityManager.createNativeQuery("""
                        UPDATE final_formula SET control_form = NULL, pinned = NULL
                        WHERE gradebook_id = :id AND pinned = 'CONTROL'
                        """)
                .setParameter("id", gradebookId)
                .executeUpdate();
    }

    /** Grows the gradebook's version (the optimistic lock of its formula, scale and statement): the new version. */
    public long bumpVersion(UUID gradebookId) {
        return number(entityManager.createNativeQuery(
                        "UPDATE gradebook SET version = version + 1 WHERE id = :id RETURNING version")
                .setParameter("id", gradebookId)
                .getSingleResult());
    }

    // ---- closing ----

    /** Marks the statement closed and grows the gradebook's version: the new version. */
    public long close(UUID gradebookId, String actor, UUID accountId, Instant now) {
        return number(entityManager.createNativeQuery("""
                        UPDATE gradebook SET closed_at = :now, closed_by = :actor, closed_by_account = :account,
                            version = version + 1
                        WHERE id = :id RETURNING version
                        """)
                .setParameter("id", gradebookId)
                .setParameter("now", now)
                .setParameter("actor", actor)
                .setParameter("account", accountId)
                .getSingleResult());
    }

    /** Opens the statement again and grows the gradebook's version: the new version. */
    public long reopen(UUID gradebookId) {
        return number(entityManager.createNativeQuery("""
                        UPDATE gradebook SET closed_at = NULL, closed_by = NULL, closed_by_account = NULL,
                            version = version + 1
                        WHERE id = :id RETURNING version
                        """)
                .setParameter("id", gradebookId)
                .getSingleResult());
    }

    /** One row of the closing log. */
    public void log(UUID gradebookId, CloseAction action, String actor, UUID accountId, String reason,
                    JsonNode checklist, int opened, int withdrawn, Instant now) {
        entityManager.createNativeQuery("""
                        INSERT INTO gradebook_close_log (id, gradebook_id, action, at, actor, actor_account_id,
                            reason, checklist, debts_opened, debts_withdrawn)
                        VALUES (:id, :gradebookId, :action, :now, :actor, :account, :reason,
                                CAST(:checklist AS jsonb), :opened, :withdrawn)
                        """)
                .setParameter("id", Ids.newId())
                .setParameter("gradebookId", gradebookId)
                .setParameter("action", action.name())
                .setParameter("now", now)
                .setParameter("actor", actor)
                .setParameter("account", accountId)
                .setParameter("reason", reason)
                .setParameter("checklist", json.writeValueAsString(checklist))
                .setParameter("opened", opened)
                .setParameter("withdrawn", withdrawn)
                .executeUpdate();
    }

    /** The closing log of the gradebook, newest first (one statement). */
    public List<CloseLogRow> closeLog(UUID gradebookId) {
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery("""
                        SELECT action AS action, at AS at, actor AS actor, reason AS reason,
                               debts_opened AS opened, debts_withdrawn AS withdrawn
                        FROM gradebook_close_log WHERE gradebook_id = :id ORDER BY at DESC, id
                        """, Tuple.class)
                .setParameter("id", gradebookId)
                .getResultList();
        return rows.stream().map(row -> new CloseLogRow(CloseAction.valueOf(text(row.get("action"))),
                instant(row.get("at")), text(row.get("actor")), text(row.get("reason")),
                (int) number(row.get("opened")), (int) number(row.get("withdrawn")))).toList();
    }

    // ---- debts ----

    public void insertDebt(UUID gradebookId, UUID studentId, JournalDebts.Reason reason, Integer gradeAtClose,
                           Instant now) {
        entityManager.createNativeQuery("""
                        INSERT INTO journal_debt (id, gradebook_id, student_id, status, reason, grade_at_close,
                            opened_at, created_at, updated_at, version)
                        VALUES (:id, :gradebookId, :studentId, 'OPEN', :reason, :grade, :now, :now, :now, 0)
                        """)
                .setParameter("id", Ids.newId())
                .setParameter("gradebookId", gradebookId)
                .setParameter("studentId", studentId)
                .setParameter("reason", reason.name())
                .setParameter("grade", gradeAtClose)
                .setParameter("now", now)
                .executeUpdate();
    }

    /** A close again: the open debt's reason and grade follow the new final. */
    public void reopenDebt(UUID debtId, JournalDebts.Reason reason, Integer gradeAtClose, Instant now) {
        entityManager.createNativeQuery("""
                        UPDATE journal_debt SET reason = :reason, grade_at_close = :grade, updated_at = :now,
                            version = version + 1
                        WHERE id = :id AND status = 'OPEN'
                        """)
                .setParameter("id", debtId)
                .setParameter("reason", reason.name())
                .setParameter("grade", gradeAtClose)
                .setParameter("now", now)
                .executeUpdate();
    }

    /** A close again found the final satisfactory: the open debt is withdrawn. */
    public void withdrawDebt(UUID debtId) {
        entityManager.createNativeQuery("DELETE FROM journal_debt WHERE id = :id AND status = 'OPEN'")
                .setParameter("id", debtId)
                .executeUpdate();
    }

    /** Sets the retake deadline; the caller checked the version under the debt's lock. */
    public void setDueDate(UUID debtId, LocalDate dueDate, Instant now) {
        entityManager.createNativeQuery("""
                        UPDATE journal_debt SET due_date = :due, updated_at = :now, version = version + 1
                        WHERE id = :id
                        """)
                .setParameter("id", debtId)
                .setParameter("due", dueDate)
                .setParameter("now", now)
                .executeUpdate();
    }

    /**
     * A retake: one more attempt with its grade; a satisfactory one liquidates the debt. The caller holds the
     * gradebook's lock and checked the version.
     */
    public void retake(UUID debtId, int grade, boolean liquidates, LocalDate on, String actor, Instant now) {
        entityManager.createNativeQuery("""
                        UPDATE journal_debt
                        SET attempts = attempts + 1, last_attempt_grade = :grade,
                            status = CASE WHEN :liquidates THEN 'LIQUIDATED' ELSE status END,
                            liquidated_grade = CASE WHEN :liquidates THEN :grade ELSE liquidated_grade END,
                            liquidated_on = CASE WHEN :liquidates THEN CAST(:on AS date) ELSE liquidated_on END,
                            liquidated_at = CASE WHEN :liquidates THEN CAST(:now AS timestamptz)
                                                 ELSE liquidated_at END,
                            liquidated_by = CASE WHEN :liquidates THEN CAST(:actor AS varchar)
                                                 ELSE liquidated_by END,
                            updated_at = :now, version = version + 1
                        WHERE id = :id
                        """)
                .setParameter("id", debtId)
                .setParameter("grade", grade)
                .setParameter("liquidates", liquidates)
                .setParameter("on", on)
                .setParameter("now", now)
                .setParameter("actor", actor)
                .executeUpdate();
    }

    // ---- rows ----

    /** What a close or a reopen did. */
    public enum CloseAction {
        CLOSE,
        REOPEN
    }

    /** A row of the closing log. */
    /** The finals' columns read with the gradebook's header. */
    public record ReadExtras(Control loadControl, FinalFormula own, FinalFormula college, List<DebtRow> debts) {
    }

    public record CloseLogRow(CloseAction action, Instant at, String actor, String reason, int debtsOpened,
                              int debtsWithdrawn) {
    }

    /**
     * A gradebook as its finals see it.
     *
     * @param own     its own formula ({@code null}: it inherits the college's)
     * @param college the college's formula
     * @param debts   its debts, by opening then student
     */
    public record BookRow(UUID gradebookId, UUID semesterId, UUID groupId, UUID disciplineId, LocalDate endsOn,
                          GradeScale scale, Control loadControl, FinalFormula own, FinalFormula college,
                          Instant closedAt, String closedBy, long revision, long version, List<DebtRow> debts) {

        public BookRow {
            debts = List.copyOf(debts);
        }

        /** The formula the finals use: the gradebook's own, otherwise the college's. */
        public FinalFormula formula() {
            return own != null ? own : college;
        }

        /** The control form: set on the gradebook's own formula, otherwise from the load. */
        public Control control() {
            return own != null && own.controlForm() != null ? own.controlForm() : loadControl;
        }

        public boolean closed() {
            return closedAt != null;
        }

        /** The debts by student. */
        public Map<UUID, DebtRow> debtsByStudent() {
            Map<UUID, DebtRow> byStudent = new TreeMap<>();
            debts.forEach(debt -> byStudent.put(debt.studentId(), debt));
            return byStudent;
        }
    }

    /** A debt of a gradebook read with it. */
    public record DebtRow(UUID id, UUID studentId, JournalDebts.Status status, JournalDebts.Reason reason,
                          Integer gradeAtClose, Instant openedAt, LocalDate dueDate, int attempts,
                          Integer lastAttemptGrade, Integer liquidatedGrade, LocalDate liquidatedOn, long version) {

        public boolean liquidated() {
            return status == JournalDebts.Status.LIQUIDATED;
        }
    }

    // ---- values ----

    private FinalFormula formula(Tuple row, String prefix, FormulaScope scope) {
        String preset = text(row.get(prefix + "_preset"));
        if (preset == null) {
            return null;
        }
        String control = text(row.get(prefix + "_control"));
        return new FinalFormula(scope, FinalPreset.valueOf(preset), weights(text(row.get(prefix + "_weights"))),
                new BigDecimal(row.get(prefix + "_exam").toString()).stripTrailingZeros(),
                Rounding.valueOf(text(row.get(prefix + "_rounding"))),
                control == null ? null : Control.valueOf(control), number(row.get(prefix + "_version")),
                text(row.get(prefix + "_by")), instant(row.get(prefix + "_at")), text(row.get(prefix + "_pinned")));
    }

    /** A formula row as {@code row_to_json} writes it; {@code null} for none. */
    private FinalFormula formulaJson(String text, FormulaScope scope) {
        if (text == null || text.isBlank()) {
            return null;
        }
        JsonNode node = json.readTree(text);
        Map<Integer, BigDecimal> weights = new TreeMap<>();
        for (JsonNode weight : node.path("kp_weights")) {
            weights.put(weight.get("number").asInt(), weight.get("weight").decimalValue().stripTrailingZeros());
        }
        String control = textOf(node.get("control_form"));
        String at = textOf(node.get("updated_at"));
        return new FinalFormula(scope, FinalPreset.valueOf(node.get("preset").asString()), weights,
                node.get("exam_weight").decimalValue().stripTrailingZeros(),
                Rounding.valueOf(node.get("rounding").asString()), control == null ? null : Control.valueOf(control),
                node.get("version").asLong(), textOf(node.get("updated_by")),
                at == null ? null : OffsetDateTime.parse(at).toInstant(), textOf(node.get("pinned")));
    }

    private static String textOf(JsonNode node) {
        return node == null || node.isNull() ? null : node.asString();
    }

    private Map<Integer, BigDecimal> weights(String text) {
        Map<Integer, BigDecimal> weights = new TreeMap<>();
        if (text == null || text.isBlank()) {
            return weights;
        }
        for (JsonNode node : json.readTree(text)) {
            weights.put(node.get("number").asInt(), node.get("weight").decimalValue().stripTrailingZeros());
        }
        return weights;
    }

    private String weights(Map<Integer, BigDecimal> weights) {
        ArrayNode array = json.createArrayNode();
        weights.entrySet().stream().sorted(Map.Entry.comparingByKey()).forEach(entry -> array.addObject()
                .put("number", entry.getKey()).put("weight", entry.getValue()));
        return json.writeValueAsString(array);
    }

    private List<DebtRow> debtRows(String text) {
        if (text == null || text.isBlank()) {
            return List.of();
        }
        List<DebtRow> debts = new ArrayList<>();
        for (JsonNode node : json.readTree(text)) {
            debts.add(new DebtRow(UUID.fromString(node.get("id").asString()),
                    UUID.fromString(node.get("studentId").asString()),
                    JournalDebts.Status.valueOf(node.get("status").asString()),
                    JournalDebts.Reason.valueOf(node.get("reason").asString()), integer(node.get("gradeAtClose")),
                    OffsetDateTime.parse(node.get("openedAt").asString()).toInstant(),
                    localDate(node.get("dueDate")), node.get("attempts").asInt(),
                    integer(node.get("lastAttemptGrade")), integer(node.get("liquidatedGrade")),
                    localDate(node.get("liquidatedOn")), node.get("version").asLong()));
        }
        debts.sort(Comparator.comparing(DebtRow::openedAt).thenComparing(DebtRow::studentId));
        return debts;
    }

    private static GradeScale scale(Tuple row) {
        return EffectiveScale.of(text(row.get("own_scale")), text(row.get("discipline_scale")),
                text(row.get("college_scale"))).scale();
    }

    private static Integer integer(Object value) {
        return value == null ? null : ((Number) value).intValue();
    }

    private static Integer integer(JsonNode node) {
        return node == null || node.isNull() ? null : node.asInt();
    }

    private static LocalDate localDate(JsonNode node) {
        return node == null || node.isNull() ? null : LocalDate.parse(node.asString());
    }
}
