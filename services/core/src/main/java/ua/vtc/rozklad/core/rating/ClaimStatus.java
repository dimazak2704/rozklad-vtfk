package ua.vtc.rozklad.core.rating;

/** Where an extra-points claim stands (R-03). */
public enum ClaimStatus {
    /** Waiting for the curator. */
    SUBMITTED,
    /** Approved: its points count in the student's rating of the semester. */
    APPROVED,
    /** Rejected with a reason. */
    REJECTED
}
