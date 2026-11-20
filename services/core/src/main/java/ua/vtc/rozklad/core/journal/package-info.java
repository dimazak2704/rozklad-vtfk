/**
 * Journal module (diploma, e-journal): gradebooks per semester × group × discipline, their columns kept in sync with
 * the dated lessons, and the dictionaries of marks and labels.
 *
 * <p>Entities and repositories live in this base package (JPA needs them there), but they are not the module's API:
 * other modules read the journal through {@code JournalQueries} and the other public read interfaces, records and
 * events of this base package. The six diploma modules ({@code curator}, {@code cabinet}, {@code rating},
 * {@code reports}, {@code assist}, {@code search}) must not touch the entities or repositories
 * ({@code ArchitectureRulesTest.diplomaModulesUseJournalAndContingentThroughApi}). Services and controllers belong in
 * sub-packages (internal to the module). No coursework module may depend on it, and it must not use {@code curator},
 * {@code rating} or {@code assist}: where it needs AI it declares an SPI here that {@code assist.internal} implements.
 */
@ApplicationModule(displayName = "Journal")
package ua.vtc.rozklad.core.journal;

import org.springframework.modulith.ApplicationModule;
