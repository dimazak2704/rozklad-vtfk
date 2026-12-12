package ua.vtc.rozklad.core.contingent.internal.roster;

/** Limits of the group-list import the web layer needs too. */
public final class RosterImportLimits {

    /** The largest uploaded list, as the web checks before sending. */
    public static final int MAX_FILE_BYTES = RosterWorkbookReader.MAX_BYTES;

    private RosterImportLimits() {
    }
}
