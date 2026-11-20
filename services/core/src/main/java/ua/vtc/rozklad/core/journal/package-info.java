/**
 * Journal module (diploma, e-journal): gradebooks per semester × group × discipline, their columns kept in sync with
 * the dated lessons, and the dictionaries of marks and labels.
 *
 * <p>Entities and repositories live in this base package and are readable by other modules; services and
 * controllers belong in sub-packages (internal to the module). No coursework module may depend on it.
 */
@ApplicationModule(displayName = "Journal")
package ua.vtc.rozklad.core.journal;

import org.springframework.modulith.ApplicationModule;
