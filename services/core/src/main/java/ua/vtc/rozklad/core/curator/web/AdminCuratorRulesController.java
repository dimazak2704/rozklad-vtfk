package ua.vtc.rozklad.core.curator.web;

import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.RulesDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.RulesUpdate;
import ua.vtc.rozklad.core.curator.internal.CuratorRulesService;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * {@code /api/admin/curator/rules} (ADMIN): the curator rule set — absence thresholds, their period and the risk
 * parameters. The PUT carries the {@code version} it read; a stale one is 409 {@code CURATOR_RULES_CHANGED}.
 */
@RestController
@RequestMapping("/api/admin/curator/rules")
class AdminCuratorRulesController {

    private final CuratorRulesService rules;

    AdminCuratorRulesController(CuratorRulesService rules) {
        this.rules = rules;
    }

    @GetMapping
    RulesDto read() {
        return rules.read();
    }

    @PutMapping
    RulesDto update(@Valid @RequestBody RulesUpdate update, CurrentUser user) {
        return rules.update(update, user.username());
    }
}
