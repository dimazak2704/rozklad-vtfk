/**
 * Search module (diploma): role-scoped search over students, groups, gradebooks and pages for the command palette.
 *
 * <p>Public API: {@link ua.vtc.rozklad.core.search.SearchQueries} and the records, events and SPIs in this base
 * package; services and controllers belong in sub-packages (internal to the module). It reads the journal and the
 * contingent only through their read APIs ({@code JournalQueries}, {@code ContingentQueries}, {@code CurrentStudent},
 * records and events), never through their entities or repositories. Must not be used by any other module: it is a
 * leaf ({@code ArchitectureRulesTest}).
 */
@ApplicationModule(displayName = "Search", allowedDependencies = {
        "journal", "contingent", "catalog", "identity", "shared"})
package ua.vtc.rozklad.core.search;

import org.springframework.modulith.ApplicationModule;
