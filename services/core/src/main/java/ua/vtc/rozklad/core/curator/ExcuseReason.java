package ua.vtc.rozklad.core.curator;

/** Why a student was away (the kind of довідка a curator enters). */
public enum ExcuseReason {
    /** Медична довідка. */
    MEDICAL,
    /** Заява батьків, сімейні обставини. */
    FAMILY,
    /** Службова: розпорядження, змагання, олімпіада, військкомат. */
    OFFICIAL,
    OTHER
}
