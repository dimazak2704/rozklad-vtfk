package ua.vtc.rozklad.core.cabinet.internal.grades;

import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;

/**
 * Error codes of the student's grades and absences (ProblemDetail {@code code}, ROADMAP §4.3 rule 1). A gradebook or
 * a column that is not the student's is a plain 404, the same as an unknown id: existence is never leaked.
 */
public final class CabinetProblems {

    /** 422: no {@code semesterId} and no active semester. */
    public static final String NO_SEMESTER = "CABINET_NO_SEMESTER";

    private CabinetProblems() {
    }

    static BusinessRuleException noSemester() {
        return new BusinessRuleException(NO_SEMESTER, "Зараз немає активного семестру: оберіть семестр.");
    }

    static NotFoundException semesterNotFound() {
        return new NotFoundException("Семестр не знайдено.");
    }

    static NotFoundException gradebookNotFound() {
        return new NotFoundException("Такої дисципліни у ваших оцінках немає.");
    }

    static NotFoundException columnNotFound() {
        return new NotFoundException("Такої оцінки у вашому журналі немає.");
    }
}
