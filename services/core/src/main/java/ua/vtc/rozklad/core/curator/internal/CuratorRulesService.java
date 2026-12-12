package ua.vtc.rozklad.core.curator.internal;

import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.curator.AbsenceLevel;
import ua.vtc.rozklad.core.curator.CuratorRuleSet;
import ua.vtc.rozklad.core.curator.CuratorRuleSetRepository;
import ua.vtc.rozklad.core.curator.CuratorRules;
import ua.vtc.rozklad.core.curator.RiskParameters;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.RiskDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.RulesDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.RulesUpdate;
import ua.vtc.rozklad.core.shared.error.FieldErrorDto;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

/**
 * The curator rule set (C-06 store, DEC-20, DEC-31): one versioned row, read by everyone who computes levels and
 * risks, changed by the admin. A PUT locks the row, compares the version and writes; a stale one is 409
 * {@value CuratorProblems#RULES_CHANGED}.
 */
@Service
public class CuratorRulesService {

    private static final Logger log = LoggerFactory.getLogger(CuratorRulesService.class);

    private final CuratorRuleSetRepository repository;

    CuratorRulesService(CuratorRuleSetRepository repository) {
        this.repository = repository;
    }

    /** The current rules; one statement. */
    @Transactional(readOnly = true)
    public CuratorRules rules() {
        return row().rules();
    }

    @Transactional(readOnly = true)
    public RulesDto read() {
        return dto(row());
    }

    /**
     * @throws FieldValidationException the critical threshold does not exceed the warning one
     * @throws org.springframework.web.ErrorResponseException 409 for a stale {@code version}
     */
    @Transactional
    public RulesDto update(RulesUpdate update, String username) {
        if (update.absenceCriticalHours() <= update.absenceWarnHours()) {
            throw new FieldValidationException(List.of(new FieldErrorDto("absenceCriticalHours",
                    "Другий поріг має бути більшим за перший.")));
        }
        if (update.risk().absenceLevel() == AbsenceLevel.NONE) {
            throw new FieldValidationException(List.of(new FieldErrorDto("risk.absenceLevel",
                    "Оберіть перший (WARN) або другий (CRITICAL) поріг.")));
        }
        CuratorRuleSet row = repository.findForUpdate(CuratorRuleSet.ID)
                .orElseThrow(() -> new IllegalStateException("curator_rule_set has no row: V2_401 not applied"));
        if (row.getVersion() != update.version()) {
            throw CuratorProblems.rulesChanged();
        }
        RiskDto risk = update.risk();
        CuratorRules rules = new CuratorRules(update.version(), update.absenceWarnHours(),
                update.absenceCriticalHours(), update.thresholdScope(),
                new RiskParameters(risk.twosMin(), risk.notCertifiedMin(),
                        risk.averageBelow().setScale(2, java.math.RoundingMode.HALF_UP), risk.absenceLevel(),
                        risk.debtsMin()));
        if (!rules.equals(row.rules())) {
            row.change(rules, username);
            repository.flush();
            log.info("Curator rules changed by {}: thresholds {}/{} per {}", username, rules.absenceWarnHours(),
                    rules.absenceCriticalHours(), rules.thresholdScope());
        }
        return dto(row);
    }

    private CuratorRuleSet row() {
        return repository.findById(CuratorRuleSet.ID)
                .orElseThrow(() -> new IllegalStateException("curator_rule_set has no row: V2_401 not applied"));
    }

    private static RulesDto dto(CuratorRuleSet row) {
        CuratorRules rules = row.rules();
        RiskParameters risk = rules.risk();
        return new RulesDto(rules.version(), rules.absenceWarnHours(), rules.absenceCriticalHours(),
                rules.thresholdScope(), new RiskDto(risk.twosMin(), risk.notCertifiedMin(), risk.averageBelow(),
                risk.absenceLevel(), risk.debtsMin()), row.getUpdatedBy(), row.getUpdatedAt());
    }
}
