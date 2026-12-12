package ua.vtc.rozklad.core.journal.web;

import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.journal.internal.finals.DebtService;
import ua.vtc.rozklad.core.journal.internal.finals.FinalFormulaService;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.CloseRequest;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.CloseResultDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.DebtDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalFormulaDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalFormulaRequest;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalsDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.RetakeRequest;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsService;

/**
 * {@code /api/me/journal/gradebooks/{id}}: the semester finals of a gradebook (lane 3-1a, J-03, J-04): the formula,
 * the finals, the closing of the statement and the retake of a debt. Roles TEACHER and ADMIN (matcher of
 * {@code /api/me/**}); who may do what inside the gradebook is the journal's access rule.
 */
@RestController
@RequestMapping("/api/me/journal/gradebooks/{id}")
class MyFinalsController {

    private final FinalsService finals;
    private final FinalFormulaService formulas;
    private final DebtService debts;

    MyFinalsController(FinalsService finals, FinalFormulaService formulas, DebtService debts) {
        this.finals = finals;
        this.formulas = formulas;
        this.debts = debts;
    }

    @GetMapping("/final-formula")
    FinalFormulaDto formula(@PathVariable UUID id) {
        return formulas.gradebookFormula(id);
    }

    @PutMapping("/final-formula")
    FinalFormulaDto updateFormula(@PathVariable UUID id, @Valid @RequestBody FinalFormulaRequest request) {
        return formulas.updateGradebook(id, request);
    }

    @GetMapping("/finals")
    FinalsDto finals(@PathVariable UUID id) {
        return finals.finals(id);
    }

    @PostMapping("/close")
    CloseResultDto close(@PathVariable UUID id, @Valid @RequestBody CloseRequest request) {
        return finals.close(id, request);
    }

    @PostMapping("/debts/{debtId}/retake")
    DebtDto retake(@PathVariable UUID id, @PathVariable UUID debtId, @Valid @RequestBody RetakeRequest request) {
        return debts.retake(id, debtId, request);
    }
}
