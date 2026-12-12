package ua.vtc.rozklad.core.curator;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * The single row of {@code curator_rule_set} (V2_401, DEC-20, DEC-31): seeded by the migration, changed only by the
 * admin, versioned for optimistic locking. Read it as {@link CuratorRules}.
 */
@Entity
@Table(name = "curator_rule_set")
public class CuratorRuleSet extends BaseEntity {

    /** The id of the only row (CHECK {@code ck_curator_rule_set_single}). */
    public static final UUID ID = UUID.fromString("c4000000-0000-4000-8000-000000000001");

    @Column(name = "absence_warn_hours", nullable = false)
    private int absenceWarnHours;

    @Column(name = "absence_critical_hours", nullable = false)
    private int absenceCriticalHours;

    @Enumerated(EnumType.STRING)
    @Column(name = "threshold_scope", nullable = false, length = 16)
    private ThresholdScope thresholdScope;

    @Column(name = "risk_twos_min", nullable = false)
    private int riskTwosMin;

    @Column(name = "risk_not_certified_min", nullable = false)
    private int riskNotCertifiedMin;

    @Column(name = "risk_average_below", nullable = false, precision = 3, scale = 2)
    private BigDecimal riskAverageBelow;

    @Enumerated(EnumType.STRING)
    @Column(name = "risk_absence_level", nullable = false, length = 16)
    private AbsenceLevel riskAbsenceLevel;

    @Column(name = "risk_debts_min", nullable = false)
    private int riskDebtsMin;

    @Column(name = "updated_by", length = 100)
    private String updatedBy;

    protected CuratorRuleSet() {
    }

    /** Replaces every value (the caller validated them; the CHECKs guard the table too). */
    public void change(CuratorRules rules, String username) {
        this.absenceWarnHours = rules.absenceWarnHours();
        this.absenceCriticalHours = rules.absenceCriticalHours();
        this.thresholdScope = rules.thresholdScope();
        this.riskTwosMin = rules.risk().twosMin();
        this.riskNotCertifiedMin = rules.risk().notCertifiedMin();
        this.riskAverageBelow = rules.risk().averageBelow();
        this.riskAbsenceLevel = rules.risk().absenceLevel();
        this.riskDebtsMin = rules.risk().debtsMin();
        this.updatedBy = username;
    }

    public CuratorRules rules() {
        return new CuratorRules(getVersion(), absenceWarnHours, absenceCriticalHours, thresholdScope,
                new RiskParameters(riskTwosMin, riskNotCertifiedMin, riskAverageBelow, riskAbsenceLevel,
                        riskDebtsMin));
    }

    public String getUpdatedBy() {
        return updatedBy;
    }
}
