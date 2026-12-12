package ua.vtc.rozklad.core.cabinet.web;

import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.ExplainDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.GradebookGradesDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.GradesDto;
import ua.vtc.rozklad.core.cabinet.internal.grades.StudentGradesService;

/**
 * {@code /api/student/me/grades/**} (STUDENT, S-05): «Мої оцінки» of the signed-in student — the semester's
 * disciplines, one discipline's columns and «як вийшла оцінка» of a column. A gradebook or column that is not the
 * student's is 404; an account not linked to a student is 403 {@code ACCOUNT_NOT_LINKED_TO_STUDENT}.
 */
@RestController
@RequestMapping("/api/student/me/grades")
class MyGradesController {

    private final StudentGradesService grades;

    MyGradesController(StudentGradesService grades) {
        this.grades = grades;
    }

    @GetMapping
    GradesDto grades(@RequestParam(required = false) UUID semesterId) {
        return grades.grades(semesterId);
    }

    @GetMapping("/{gradebookId}")
    GradebookGradesDto gradebook(@PathVariable UUID gradebookId) {
        return grades.gradebook(gradebookId);
    }

    @GetMapping("/{gradebookId}/columns/{columnId}/explain")
    ExplainDto explain(@PathVariable UUID gradebookId, @PathVariable UUID columnId) {
        return grades.explain(gradebookId, columnId);
    }
}
