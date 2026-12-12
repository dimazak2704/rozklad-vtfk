package ua.vtc.rozklad.core.classroom;

/**
 * What happened to the group's curator when the class was created: added as a co-teacher directly (a domain admin
 * may do it), invited (everyone else: only admins add teachers directly), skipped (the setting is off, the group has
 * no curator or the curator has no e-mail, or the curator owns the class), or failed (Google refused; the class
 * itself exists).
 */
public enum CuratorState {
    ADDED,
    INVITED,
    SKIPPED,
    FAILED
}
