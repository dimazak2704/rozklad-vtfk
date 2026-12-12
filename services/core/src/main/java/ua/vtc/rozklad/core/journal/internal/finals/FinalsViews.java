package ua.vtc.rozklad.core.journal.internal.finals;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ua.vtc.rozklad.core.journal.JournalDebts;
import ua.vtc.rozklad.core.journal.JournalFinals.Control;
import ua.vtc.rozklad.core.journal.internal.finals.FinalCalculator.Result;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsAssembler.Sheet;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.DebtRefDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalFormulaDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalTermDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalValueDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalsStateDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.KpWeightDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsStore.BookRow;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsStore.DebtRow;

/** The finals' DTOs from the computed sheet: one mapping for the grid, the finals endpoint and the close. */
public final class FinalsViews {

    private FinalsViews() {
    }

    /** The finals of the sheet, in its students' order. */
    public static List<FinalValueDto> values(Sheet sheet) {
        Map<UUID, DebtRow> debts = sheet.book().debtsByStudent();
        List<FinalValueDto> values = new ArrayList<>(sheet.results().size());
        sheet.results().forEach((studentId, result) -> values.add(value(sheet.finalColumnId(), studentId, result,
                debts.get(studentId))));
        return values;
    }

    static FinalValueDto value(UUID columnId, UUID studentId, Result result, DebtRow debt) {
        WeightedAverageCalculator.Result computed = result.computed();
        List<FinalTermDto> terms = computed.terms().stream()
                .map(term -> new FinalTermDto(term.key(), term.label(), term.columnId(), term.value(), term.weight(),
                        term.note()))
                .toList();
        List<String> missing = computed.missing().stream().map(WeightedAverageCalculator.Term::key).toList();
        return new FinalValueDto(studentId, columnId, result.value(), result.display(), result.status(),
                result.passed(), computed.value(), computed.exact(), computed.text(), terms, missing, result.reason(),
                result.fallback(), debt == null ? null : debt(debt));
    }

    static DebtRefDto debt(DebtRow debt) {
        return new DebtRefDto(debt.id(), debt.status(), debt.reason(), debt.gradeAtClose(), debt.dueDate(),
                debt.attempts(), debt.lastAttemptGrade(), debt.liquidatedGrade(), debt.liquidatedOn(),
                debt.version());
    }

    /** The finals' state of the gradebook. */
    public static FinalsStateDto state(Sheet sheet) {
        BookRow book = sheet.book();
        int open = (int) book.debts().stream().filter(debt -> debt.status() == JournalDebts.Status.OPEN).count();
        int liquidated = book.debts().size() - open;
        return new FinalsStateDto(book.control(), book.scale(), formula(book), sheet.finalColumnId(),
                sheet.examColumnId(), book.closed(), book.closedAt(), book.closedBy(), open, liquidated,
                book.version());
    }

    /** The formula a gradebook's finals use, as its dialog shows it (version: the gradebook's). */
    public static FinalFormulaDto formula(BookRow book) {
        FinalFormula formula = book.formula();
        Control own = book.own() == null ? null : book.own().controlForm();
        return new FinalFormulaDto(formula.scope(), formula.preset(), weights(formula), formula.examWeight(),
                formula.rounding(), own, book.loadControl(), book.control(), book.own() != null
                && book.own().pinned() != null, formula.updatedBy(), formula.updatedAt(), book.version());
    }

    /** The college's formula as the admin's dialog shows it (version: its row's). */
    public static FinalFormulaDto college(FinalFormula formula) {
        return new FinalFormulaDto(FormulaScope.COLLEGE, formula.preset(), weights(formula), formula.examWeight(),
                formula.rounding(), null, null, null, false, formula.updatedBy(), formula.updatedAt(),
                formula.version());
    }

    private static List<KpWeightDto> weights(FinalFormula formula) {
        return formula.kpWeights().entrySet().stream()
                .map(entry -> new KpWeightDto(entry.getKey(), entry.getValue()))
                .toList();
    }
}
