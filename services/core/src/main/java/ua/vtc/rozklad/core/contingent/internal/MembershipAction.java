package ua.vtc.rozklad.core.contingent.internal;

/**
 * A change of a student's studies recorded by the admin: зарахування, переведення, академвідпустка,
 * відрахування, поновлення.
 */
public enum MembershipAction {
    ENROLL,
    TRANSFER,
    LEAVE,
    EXPEL,
    RETURN
}
