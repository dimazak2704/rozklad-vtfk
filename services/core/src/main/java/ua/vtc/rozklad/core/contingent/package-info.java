/**
 * Contingent module: students, their group membership history, dated funding and subgroup assignments.
 *
 * <p>Entities and repositories live in this base package and are readable by other modules
 * ({@link ua.vtc.rozklad.core.contingent.ContingentQueries} is the read API); services and controllers
 * belong in sub-packages (internal to the module). No coursework module may depend on it.
 */
@ApplicationModule(displayName = "Contingent")
package ua.vtc.rozklad.core.contingent;

import org.springframework.modulith.ApplicationModule;
