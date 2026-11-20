package ua.vtc.rozklad.core.contingent;

/**
 * Why a membership span starts. {@code PROMOTION} is reserved for the move to the next course; the
 * admin API does not offer it until the college's year rollover is designed.
 */
public enum MembershipReason {
    ENROLL,
    TRANSFER,
    PROMOTION,
    RETURN
}
