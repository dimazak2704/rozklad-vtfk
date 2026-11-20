/**
 * Assist module (diploma): AI help without personal data — masking against the caller's roster, per-purpose
 * switches, calls to the importer's assist endpoint and masked suggestions.
 *
 * <p>Public API: {@link ua.vtc.rozklad.core.assist.AssistFacade} and the records, events and SPIs in this base
 * package; services and controllers belong in sub-packages (internal to the module). It reads the journal and the
 * contingent only through their read APIs ({@code JournalQueries}, {@code ContingentQueries}, {@code CurrentStudent},
 * records and events), never through their entities or repositories. Must not be used by coursework modules,
 * {@code journal} and {@code contingent} ({@code ArchitectureRulesTest}); where those two need AI they declare an SPI
 * in their own package, which {@code assist.internal} implements.
 */
@ApplicationModule(displayName = "Assist", allowedDependencies = {
        "journal", "contingent", "catalog", "calendar", "identity", "settings", "shared"})
package ua.vtc.rozklad.core.assist;

import org.springframework.modulith.ApplicationModule;
