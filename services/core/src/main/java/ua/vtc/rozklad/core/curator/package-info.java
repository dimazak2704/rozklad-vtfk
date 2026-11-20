/**
 * Curator module (diploma): the curator's view of the own group — overview, attendance in hours, excuses (довідки),
 * risks, notes and alerts. The curator is derived from {@code group.curator_teacher_id}; there is no curator role.
 *
 * <p>Public API: {@link ua.vtc.rozklad.core.curator.CuratorQueries} and the records, events and SPIs in this base
 * package; services and controllers belong in sub-packages (internal to the module). It reads the journal and the
 * contingent only through their read APIs ({@code JournalQueries}, {@code ContingentQueries}, {@code CurrentStudent},
 * records and events), never through their entities or repositories. Must not be used by coursework modules,
 * {@code journal}, {@code contingent} and {@code assist} ({@code ArchitectureRulesTest}).
 */
@ApplicationModule(displayName = "Curator", allowedDependencies = {
        "journal", "contingent", "assist", "catalog", "calendar", "identity", "settings", "shared"})
package ua.vtc.rozklad.core.curator;

import org.springframework.modulith.ApplicationModule;
