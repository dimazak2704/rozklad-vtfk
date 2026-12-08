package ua.vtc.rozklad.core.journal;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * The journal's control period (КП) values for other modules (lane 1-1a, J-01). Values are computed on read with
 * the rules of the gradebook grid ({@code GradebookDto.derived}); an override wins. The caller does its own access
 * check. A fixed number of statements whatever the number of gradebooks.
 */
public interface ControlPeriods {

    /**
     * The values of every КП column of the gradebooks, by gradebook id: one per (column, student) that has a value
     * or «н/а» (a student with nothing to count in the period is left out), ordered by the column's date and
     * number, then the student id. A gradebook without КП columns is absent.
     */
    Map<UUID, List<ControlPeriodValue>> valuesOf(Collection<UUID> gradebookIds);
}
