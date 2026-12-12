package ua.vtc.rozklad.core.journal.internal.finals;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.JournalDebts;
import ua.vtc.rozklad.core.journal.JournalFinals.Control;
import ua.vtc.rozklad.core.journal.JournalFinals.Status;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.internal.finals.WeightedAverageCalculator.Note;
import ua.vtc.rozklad.core.journal.internal.finals.WeightedAverageCalculator.Term;

/**
 * Pure rules of one student's semester final (J-03, DEC-23, DEC-24):
 * <ol>
 *   <li>The semester part by the preset: the КП values with equal weights (KP_AVERAGE), with the formula's weights by
 *       number (KP_WEIGHTED; КП without a weight are left out) or the row average (GRADES_AVERAGE). A gradebook
 *       without КП, or without any КП that has a weight, falls back to the row average, and the explanation says so.
 *       A КП cell holding «на» (a mark that counts as 0) makes the КП 0 with its weight kept.</li>
 *   <li>With the control form EXAM the semester part weighs {@code 1 − examWeight} and the exam {@code examWeight};
 *       the exam is the EXAM column's grade, «на» counts 0, a mark that does not count (such as «н») leaves the exam
 *       missing.</li>
 *   <li>The weighted mean is rounded once to a whole grade and kept inside the scale (the college's 1..5 has no 0:
 *       an all-«на» final is 1).</li>
 *   <li>What wins over the formula: a liquidated debt's retake grade (RETAKEN), else a grade set in the final column
 *       with a reason (OVERRIDDEN), else «на» in the final column (NOT_CERTIFIED). A missing part gives no value
 *       (INCOMPLETE).</li>
 *   <li>The final is satisfactory above the scale's unsatisfactory maximum; a credit shows «зар»/«нз».</li>
 * </ol>
 */
public final class FinalCalculator {

    public static final String KP_KEY = "KP%d";
    public static final String EXAM_KEY = "EXAM";
    public static final String AVERAGE_KEY = "AVERAGE";
    static final String AVERAGE_LABEL = "Середній бал";
    static final String EXAM_LABEL = "Іспит";
    static final String CREDITED = "зар";
    static final String NOT_CREDITED = "нз";
    static final String NOT_CERTIFIED = "на";

    private static final MathContext EXACT = new MathContext(20, RoundingMode.HALF_EVEN);
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("dd.MM.yyyy");

    private FinalCalculator() {
    }

    /** A control period (КП) column of the gradebook: its number and column. */
    public record Kp(int number, UUID columnId) {
    }

    /**
     * What the formula of one gradebook works with.
     *
     * @param kps          the gradebook's КП columns that are not hidden, by number
     * @param examColumnId the EXAM column ({@code null}: none)
     */
    public record Book(Control control, FinalFormula formula, GradeScale scale, List<Kp> kps, UUID examColumnId) {

        public Book {
            Objects.requireNonNull(control, "control");
            Objects.requireNonNull(formula, "formula");
            Objects.requireNonNull(scale, "scale");
            kps = List.copyOf(kps);
        }
    }

    /**
     * A КП's value for the student.
     *
     * @param value        the КП value ({@code null}: too few or no grades)
     * @param tooFew       fewer grades than the КП's minimum
     * @param notCertified the КП cell holds «на» (a mark counting as 0) and no grade
     */
    public record KpValue(BigDecimal value, boolean tooFew, boolean notCertified) {
    }

    /** A stored cell: its grade, its mark's average mode and value, the override reason. */
    public record Cell(Integer grade, MarkAverageMode markMode, BigDecimal markValue, String overrideReason) {
    }

    /** The retake that liquidated the student's debt. */
    public record Retake(int grade, LocalDate on, Integer gradeAtClose) {
    }

    /**
     * Everything of one student.
     *
     * @param kps       КП values by column id (absent: nothing in the КП)
     * @param exam      the EXAM cell ({@code null}: none)
     * @param average   the row average ({@code null}: nothing counts)
     * @param finalCell the cell of the final column ({@code null}: none)
     * @param retake    the liquidating retake ({@code null}: none)
     */
    public record Student(Map<UUID, KpValue> kps, Cell exam, BigDecimal average, Cell finalCell, Retake retake) {

        public Student {
            kps = Map.copyOf(kps);
        }
    }

    /**
     * One final.
     *
     * @param value       the final in the scale ({@code null}: not certified, incomplete)
     * @param passed      satisfactory ({@code null} without a value)
     * @param display     what the statement shows: the grade, «зар»/«нз» for a credit, «на»; {@code null}:
     *                    incomplete
     * @param reason      why the value differs from the formula: the override's reason, the retake
     * @param computed    the formula's result behind an override, a retake or «на»
     * @param fallback    the КП part fell back to the row average (no КП, or none with a weight)
     */
    public record Result(BigDecimal value, Status status, Boolean passed, String display, String reason,
                         WeightedAverageCalculator.Result computed, boolean fallback) {

        public boolean overridden() {
            return status == Status.OVERRIDDEN;
        }
    }

    /** The student's final in the gradebook. */
    public static Result compute(Book book, Student student) {
        Objects.requireNonNull(book, "book");
        Objects.requireNonNull(student, "student");
        List<Term> semester = new ArrayList<>();
        boolean fallback = semesterTerms(book, student, semester);
        List<Term> terms = semester;
        BigDecimal examWeight = book.formula().examWeight();
        if (book.control() == Control.EXAM) {
            terms = new ArrayList<>();
            BigDecimal semesterWeight = BigDecimal.ONE.subtract(examWeight);
            BigDecimal total = semester.stream().map(Term::weight).reduce(BigDecimal.ZERO, BigDecimal::add);
            for (Term term : semester) {
                BigDecimal weight = total.signum() == 0 ? BigDecimal.ZERO
                        : term.weight().multiply(semesterWeight, EXACT).divide(total, EXACT);
                terms.add(new Term(term.key(), term.label(), term.columnId(), term.value(), weight, term.note()));
            }
            terms.add(examTerm(book, student.exam(), examWeight));
        }
        WeightedAverageCalculator.Result computed = WeightedAverageCalculator.compute(terms,
                book.formula().rounding());
        BigDecimal formulaValue = computed.value() == null ? null : clamp(computed.value(), book.scale());

        if (student.retake() != null) {
            Retake retake = student.retake();
            String was = retake.gradeAtClose() == null ? NOT_CERTIFIED : String.valueOf(retake.gradeAtClose());
            return result(book, BigDecimal.valueOf(retake.grade()), Status.RETAKEN,
                    "Перескладання %s: %d (було %s)".formatted(DATE.format(retake.on()), retake.grade(), was),
                    computed, fallback);
        }
        Cell own = student.finalCell();
        if (own != null && own.grade() != null) {
            String reason = own.overrideReason() == null || own.overrideReason().isBlank()
                    ? "Виставлено вручну" : own.overrideReason().strip();
            return result(book, BigDecimal.valueOf(own.grade()), Status.OVERRIDDEN, reason, computed, fallback);
        }
        if (own != null && own.markMode() == MarkAverageMode.ZERO) {
            return new Result(null, Status.NOT_CERTIFIED, false, NOT_CERTIFIED, "Не атестовано", computed,
                    fallback);
        }
        if (formulaValue == null) {
            return new Result(null, Status.INCOMPLETE, null, null, null, computed, fallback);
        }
        return result(book, formulaValue, Status.COMPUTED, null, computed, fallback);
    }

    /**
     * The debt a closed statement opens for the final: none without semester control, for a satisfactory final and
     * for one already retaken; {@code null} for an incomplete final too (closing refuses those).
     */
    public static JournalDebts.Reason debtReason(Control control, Result result) {
        if (control == Control.NONE || result.status() == Status.RETAKEN
                || result.status() == Status.INCOMPLETE) {
            return null;
        }
        if (result.status() == Status.NOT_CERTIFIED) {
            return JournalDebts.Reason.NOT_CERTIFIED;
        }
        if (Boolean.TRUE.equals(result.passed())) {
            return null;
        }
        return control == Control.CREDIT ? JournalDebts.Reason.NOT_CREDITED : JournalDebts.Reason.UNSATISFACTORY;
    }

    /** Whether the grade is satisfactory on the scale. */
    public static boolean passes(int grade, GradeScale scale) {
        return grade > scale.unsatisfactoryMax();
    }

    private static Result result(Book book, BigDecimal value, Status status, String reason,
                                 WeightedAverageCalculator.Result computed, boolean fallback) {
        boolean passed = passes(value.intValue(), book.scale());
        String display = book.control() == Control.CREDIT ? (passed ? CREDITED : NOT_CREDITED)
                : value.toPlainString();
        return new Result(value, status, passed, display, reason, computed, fallback);
    }

    /** @return whether the КП part fell back to the row average */
    private static boolean semesterTerms(Book book, Student student, List<Term> terms) {
        FinalFormula formula = book.formula();
        if (formula.preset() == FinalPreset.GRADES_AVERAGE) {
            terms.add(averageTerm(student));
            return false;
        }
        List<Kp> kps = book.kps();
        if (formula.preset() == FinalPreset.KP_WEIGHTED) {
            kps = kps.stream().filter(kp -> weightOf(formula, kp).signum() > 0).toList();
        }
        if (kps.isEmpty()) {
            terms.add(averageTerm(student));
            return true;
        }
        for (Kp kp : kps) {
            BigDecimal weight = formula.preset() == FinalPreset.KP_WEIGHTED ? weightOf(formula, kp) : BigDecimal.ONE;
            KpValue value = student.kps().get(kp.columnId());
            String label = "КП" + kp.number();
            String key = KP_KEY.formatted(kp.number());
            if (value != null && value.notCertified()) {
                terms.add(new Term(key, label, kp.columnId(), BigDecimal.ZERO, weight, Note.NOT_CERTIFIED));
            } else if (value == null || value.value() == null) {
                terms.add(new Term(key, label, kp.columnId(), null, weight,
                        value != null && value.tooFew() ? Note.TOO_FEW_GRADES : Note.MISSING));
            } else {
                terms.add(new Term(key, label, kp.columnId(), value.value(), weight, Note.NONE));
            }
        }
        return false;
    }

    private static BigDecimal weightOf(FinalFormula formula, Kp kp) {
        return formula.kpWeights().getOrDefault(kp.number(), BigDecimal.ZERO);
    }

    private static Term averageTerm(Student student) {
        return new Term(AVERAGE_KEY, AVERAGE_LABEL, null, student.average(), BigDecimal.ONE,
                student.average() == null ? Note.MISSING : Note.NONE);
    }

    private static Term examTerm(Book book, Cell exam, BigDecimal weight) {
        UUID column = book.examColumnId();
        if (exam == null) {
            return new Term(EXAM_KEY, EXAM_LABEL, column, null, weight, Note.MISSING);
        }
        if (exam.grade() != null) {
            return new Term(EXAM_KEY, EXAM_LABEL, column, BigDecimal.valueOf(exam.grade()), weight, Note.NONE);
        }
        if (exam.markMode() == MarkAverageMode.ZERO) {
            return new Term(EXAM_KEY, EXAM_LABEL, column, BigDecimal.ZERO, weight, Note.NOT_CERTIFIED);
        }
        if (exam.markMode() == MarkAverageMode.VALUE && exam.markValue() != null) {
            return new Term(EXAM_KEY, EXAM_LABEL, column, exam.markValue(), weight, Note.NONE);
        }
        return new Term(EXAM_KEY, EXAM_LABEL, column, null, weight, Note.MISSING);
    }

    private static BigDecimal clamp(BigDecimal value, GradeScale scale) {
        if (value.compareTo(BigDecimal.valueOf(scale.min())) < 0) {
            return BigDecimal.valueOf(scale.min());
        }
        if (value.compareTo(BigDecimal.valueOf(scale.max())) > 0) {
            return BigDecimal.valueOf(scale.max());
        }
        return value;
    }
}
