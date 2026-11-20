package ua.vtc.rozklad.core.reports.web;

import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.reports.internal.ReportDtos.SignatoriesDto;
import ua.vtc.rozklad.core.reports.internal.ReportDtos.SignatoriesRequest;
import ua.vtc.rozklad.core.reports.internal.SignatoryService;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * {@code /api/admin/reports/signatories/{kind}} (ADMIN): the signatories printed under a report kind's documents.
 * PUT replaces the whole list with the {@code version} of the last GET ({@code null} for a new list); stale → 409
 * {@code SIGNATORIES_CHANGED}.
 */
@RestController
@RequestMapping("/api/admin/reports/signatories")
@Tag(name = "Документи (адміністрація)")
class ReportSignatoriesController {

    private final SignatoryService signatories;

    ReportSignatoriesController(SignatoryService signatories) {
        this.signatories = signatories;
    }

    @GetMapping("/{kind}")
    SignatoriesDto get(@PathVariable String kind) {
        return signatories.get(kind);
    }

    @PutMapping("/{kind}")
    SignatoriesDto replace(@PathVariable String kind, @Valid @RequestBody SignatoriesRequest request,
                           CurrentUser user) {
        return signatories.replace(kind, request, user.username());
    }
}
