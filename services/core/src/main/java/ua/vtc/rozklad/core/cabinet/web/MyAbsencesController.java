package ua.vtc.rozklad.core.cabinet.web;

import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.AbsencesDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.StudentAbsencesService;

/**
 * {@code /api/student/me/absences} (STUDENT, S-06): «Мої пропуски» of the signed-in student in hours, excused and
 * unexcused, for the semester ({@code semesterId}, otherwise the active one).
 */
@RestController
@RequestMapping("/api/student/me/absences")
class MyAbsencesController {

    private final StudentAbsencesService absences;

    MyAbsencesController(StudentAbsencesService absences) {
        this.absences = absences;
    }

    @GetMapping
    AbsencesDto absences(@RequestParam(required = false) UUID semesterId) {
        return absences.absences(semesterId);
    }
}
