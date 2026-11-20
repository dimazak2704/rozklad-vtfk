/**
 * Rating module (diploma): the rating formula as a setting, coefficients, draft → approval → publication of rating
 * snapshots and extra points.
 *
 * <p>Public API: {@link ua.vtc.rozklad.core.rating.RatingQueries} and the records, events and SPIs in this base
 * package; services and controllers belong in sub-packages (internal to the module). It reads the journal and the
 * contingent only through their read APIs ({@code JournalQueries}, {@code ContingentQueries}, {@code CurrentStudent},
 * records and events), never through their entities or repositories. Must not be used by coursework modules,
 * {@code curator} and {@code journal} ({@code ArchitectureRulesTest}).
 */
@ApplicationModule(displayName = "Rating", allowedDependencies = {
        "journal", "contingent", "curator", "catalog", "calendar", "identity", "shared"})
package ua.vtc.rozklad.core.rating;

import org.springframework.modulith.ApplicationModule;
