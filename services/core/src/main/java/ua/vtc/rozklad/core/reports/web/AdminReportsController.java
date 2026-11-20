package ua.vtc.rozklad.core.reports.web;

import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.reports.ReportChannel;
import ua.vtc.rozklad.core.reports.internal.DocumentJobService;

/** {@code /api/admin/reports/**} (ADMIN): every report of the college ({@link ReportEndpoints}). */
@RestController
@RequestMapping(AdminReportsController.BASE)
@Tag(name = "Документи (адміністрація)")
class AdminReportsController extends ReportEndpoints {

    static final String BASE = "/api/admin/reports";

    AdminReportsController(DocumentJobService jobs) {
        super(jobs, ReportChannel.ADMIN);
    }

    @Override
    String jobsPath() {
        return BASE + "/jobs";
    }
}
