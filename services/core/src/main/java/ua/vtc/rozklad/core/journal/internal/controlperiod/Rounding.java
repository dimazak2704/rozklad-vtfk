package ua.vtc.rozklad.core.journal.internal.controlperiod;

import java.math.RoundingMode;

/** How the average of a control period (КП) is rounded to its decimals: half up (default), down or up. */
public enum Rounding {
    HALF_UP(RoundingMode.HALF_UP),
    FLOOR(RoundingMode.FLOOR),
    CEIL(RoundingMode.CEILING);

    private final RoundingMode mode;

    Rounding(RoundingMode mode) {
        this.mode = mode;
    }

    public RoundingMode mode() {
        return mode;
    }
}
