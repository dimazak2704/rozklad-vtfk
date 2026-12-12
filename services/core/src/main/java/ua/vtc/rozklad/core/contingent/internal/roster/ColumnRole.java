package ua.vtc.rozklad.core.contingent.internal.roster;

import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor;

/**
 * What a column of a group list holds. The AI roles of {@link RosterLayoutAdvisor.Role} plus {@link #GROUP}, which
 * only the rules (a header «Група» or values that are group codes) and the user's overrides set.
 */
public enum ColumnRole {
    FULL_NAME, LAST_NAME, FIRST_NAME, MIDDLE_NAME, RECORD_BOOK, EMAIL, PHONE, SUBGROUP, BIRTH_DATE, FUNDING, NOTE,
    ROW_NUMBER, GROUP, IGNORE;

    /** Roles that carry a part of the student's name. */
    public boolean namePart() {
        return this == FULL_NAME || this == LAST_NAME || this == FIRST_NAME || this == MIDDLE_NAME;
    }

    /** At most one column may have this role ({@code IGNORE} and {@code NOTE} may repeat). */
    public boolean unique() {
        return this != IGNORE && this != NOTE;
    }

    /** Stored by the import (the others are only recognised). */
    public boolean imported() {
        return namePart() || this == RECORD_BOOK || this == EMAIL || this == SUBGROUP || this == FUNDING
                || this == GROUP;
    }

    static ColumnRole of(RosterLayoutAdvisor.Role role) {
        return valueOf(role.name());
    }
}
