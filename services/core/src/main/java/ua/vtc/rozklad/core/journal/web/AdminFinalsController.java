package ua.vtc.rozklad.core.journal.web;

import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.journal.internal.finals.FinalFormulaService;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalFormulaDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.FinalFormulaRequest;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.ReopenRequest;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsDtos.ReopenResultDto;
import ua.vtc.rozklad.core.journal.internal.finals.FinalsService;

/**
 * {@code /api/admin/journal}: the college's default final formula and the reopening of a closed statement (lane
 * 3-1a, J-03, DEC-23). Role ADMIN (matcher of {@code /api/admin/**}).
 */
@RestController
@RequestMapping("/api/admin/journal")
class AdminFinalsController {

    private final FinalFormulaService formulas;
    private final FinalsService finals;

    AdminFinalsController(FinalFormulaService formulas, FinalsService finals) {
        this.formulas = formulas;
        this.finals = finals;
    }

    @GetMapping("/final-formula")
    FinalFormulaDto formula() {
        return formulas.collegeFormula();
    }

    @PutMapping("/final-formula")
    FinalFormulaDto updateFormula(@Valid @RequestBody FinalFormulaRequest request) {
        return formulas.updateCollege(request);
    }

    @PostMapping("/gradebooks/{id}/reopen")
    ReopenResultDto reopen(@PathVariable UUID id,
                           @RequestHeader(value = HttpHeaders.IF_MATCH, required = false) String ifMatch,
                           @Valid @RequestBody(required = false) ReopenRequest request) {
        return finals.reopen(id, ifMatch, request);
    }
}
