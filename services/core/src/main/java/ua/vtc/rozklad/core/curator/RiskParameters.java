package ua.vtc.rozklad.core.curator;

import java.math.BigDecimal;
import java.util.Objects;

/**
 * Parameters of the transparent risk rules (C-06) read by {@code RiskRules} (lane 2-5a) and the debts view (4-2a). A
 * student is «у ризику» when any rule fires.
 *
 * @param twosMin         unsatisfactory grades in one discipline that make a risk
 * @param notCertifiedMin «на» (not certified) cells in one discipline that make a risk
 * @param averageBelow    a discipline average below this, in five points after the rating conversion, is a risk
 * @param absenceLevel    the absence level from which absences are a risk
 * @param debtsMin        academic debts that make a risk
 */
public record RiskParameters(int twosMin, int notCertifiedMin, BigDecimal averageBelow, AbsenceLevel absenceLevel,
                             int debtsMin) {

    public RiskParameters {
        Objects.requireNonNull(averageBelow, "averageBelow");
        Objects.requireNonNull(absenceLevel, "absenceLevel");
        if (absenceLevel == AbsenceLevel.NONE) {
            throw new IllegalArgumentException("A risk absence level is WARN or CRITICAL");
        }
    }
}
