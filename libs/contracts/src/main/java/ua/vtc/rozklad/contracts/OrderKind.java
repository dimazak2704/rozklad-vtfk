package ua.vtc.rozklad.contracts;

/**
 * Main order (розпорядження), an amendment (доповнення) published after it for the same date, or the
 * working copy of a correction of a published main order (виправлення). The college corrects a published order
 * under the same number, so a CORRECTION is only ever a DRAFT: publishing it rewrites the main order, and no
 * event or public document carries the kind CORRECTION. AMENDMENT stays for amendments already published and for
 * paper orders imported as text.
 */
public enum OrderKind {
    ORDER,
    AMENDMENT,
    CORRECTION
}
