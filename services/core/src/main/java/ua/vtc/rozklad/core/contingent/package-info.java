/**
 * Contingent module: students, their group membership history, dated funding and subgroup assignments.
 *
 * <p>Entities and repositories live in this base package (JPA needs them there), but they are not the module's API:
 * other modules read the contingent through {@link ua.vtc.rozklad.core.contingent.ContingentQueries},
 * {@code CurrentStudent} and the records and events of this base package. The six diploma modules ({@code curator},
 * {@code cabinet}, {@code rating}, {@code reports}, {@code assist}, {@code search}) must not touch the entities or
 * repositories ({@code ArchitectureRulesTest.diplomaModulesUseJournalAndContingentThroughApi}). Services and
 * controllers belong in sub-packages (internal to the module). No coursework module may depend on it, and it must not
 * use {@code curator} or {@code assist}: where it needs AI it declares an SPI here that {@code assist.internal}
 * implements.
 */
@ApplicationModule(displayName = "Contingent")
package ua.vtc.rozklad.core.contingent;

import org.springframework.modulith.ApplicationModule;
