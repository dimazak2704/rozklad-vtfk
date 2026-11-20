package ua.vtc.rozklad.core.reports.web;

import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.reports.ReportChannel;
import ua.vtc.rozklad.core.reports.internal.DocumentJobService;

/** {@code /api/student/me/documents/**} (STUDENT): documents about the signed-in student ({@link ReportEndpoints}). */
@RestController
@RequestMapping(StudentDocumentsController.BASE)
@Tag(name = "Мої документи (студент)")
class StudentDocumentsController extends ReportEndpoints {

    static final String BASE = "/api/student/me/documents";

    StudentDocumentsController(DocumentJobService jobs) {
        super(jobs, ReportChannel.STUDENT);
    }

    @Override
    String jobsPath() {
        return BASE + "/jobs";
    }
}
