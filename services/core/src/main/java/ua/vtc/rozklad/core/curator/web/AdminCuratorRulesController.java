package ua.vtc.rozklad.core.curator.web;

import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.RulesDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.RulesUpdate;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.RulesDraft;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.RulesPreviewDto;
import ua.vtc.rozklad.core.curator.internal.CuratorRulesService;
import ua.vtc.rozklad.core.curator.internal.RiskService;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * {@code /api/admin/curator/rules} (ADMIN): the curator rule set — absence thresholds, their period and the risk
 * parameters. The PUT carries the {@code version} it read; a stale one is 409 {@code CURATOR_RULES_CHANGED}.
 */
@RestController
@RequestMapping("/api/admin/curator/rules")
class AdminCuratorRulesController {

    private final CuratorRulesService rules;
    private final RiskService risks;

    AdminCuratorRulesController(CuratorRulesService rules, RiskService risks) {
        this.rules = rules;
        this.risks = risks;
    }

    @GetMapping
    RulesDto read() {
        return rules.read();
    }

    @PutMapping
    RulesDto update(@Valid @RequestBody RulesUpdate update, CurrentUser user) {
        return rules.update(update, user.username());
    }

    /** The live count of the rule editor: who the draft rules put at risk now; nothing is saved. */
    @PostMapping("/preview")
    RulesPreviewDto preview(@Valid @RequestBody RulesDraft draft, CurrentUser user) {
        return risks.preview(draft, user);
    }
}
