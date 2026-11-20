package ua.vtc.rozklad.core.contingent;

/**
 * Why a membership span ends. {@code LEAVE} (академвідпустка) and {@code EXPEL} (відрахування) end the
 * studies; {@code TRANSFER} and {@code PROMOTION} are followed by a span in another group. {@code GRADUATE}
 * is reserved and not offered by the admin API yet.
 */
public enum MembershipEndReason {
    TRANSFER,
    PROMOTION,
    LEAVE,
    EXPEL,
    GRADUATE
}
