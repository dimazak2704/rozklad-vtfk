package ua.vtc.rozklad.core.reports.web;

import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.reports.ReportChannel;
import ua.vtc.rozklad.core.reports.internal.DocumentJobService;

/**
 * {@code /api/me/reports/**} (TEACHER, ADMIN): a curator's reports of own groups, a teacher's reports about
 * themselves ({@link ReportEndpoints}).
 */
@RestController
@RequestMapping(MyReportsController.BASE)
@Tag(name = "Документи (викладач, куратор)")
class MyReportsController extends ReportEndpoints {

    static final String BASE = "/api/me/reports";

    MyReportsController(DocumentJobService jobs) {
        super(jobs, ReportChannel.STAFF);
    }

    @Override
    String jobsPath() {
        return BASE + "/jobs";
    }
}
