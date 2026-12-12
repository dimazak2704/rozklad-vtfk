package ua.vtc.rozklad.core.curator;

import java.util.Objects;

/**
 * The college's curator rule set (DEC-20, DEC-31): absence thresholds in unexcused hours, the period they apply to
 * and the risk parameters. One versioned row edited by the admin.
 */
public record CuratorRules(long version, int absenceWarnHours, int absenceCriticalHours, ThresholdScope thresholdScope,
                           RiskParameters risk) {

    public CuratorRules {
        Objects.requireNonNull(thresholdScope, "thresholdScope");
        Objects.requireNonNull(risk, "risk");
        if (absenceWarnHours < 1 || absenceCriticalHours <= absenceWarnHours) {
            throw new IllegalArgumentException("Thresholds must grow: " + absenceWarnHours + " < "
                    + absenceCriticalHours);
        }
    }

    /** The level of a number of unexcused hours: a threshold reached counts (20 of 20 is WARN). */
    public AbsenceLevel levelOf(int unexcusedHours) {
        if (unexcusedHours >= absenceCriticalHours) {
            return AbsenceLevel.CRITICAL;
        }
        return unexcusedHours >= absenceWarnHours ? AbsenceLevel.WARN : AbsenceLevel.NONE;
    }
}
