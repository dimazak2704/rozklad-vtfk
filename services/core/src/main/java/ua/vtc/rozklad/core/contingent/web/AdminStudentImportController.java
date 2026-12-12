package ua.vtc.rozklad.core.contingent.web;

import jakarta.validation.Valid;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.UUID;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.ApplyRequest;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.ImportPreview;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.PreviewParams;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportException;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportLimits;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportService;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterTemplate;
import ua.vtc.rozklad.core.identity.CurrentUserService;

/**
 * Group-list import from any Excel/CSV file or pasted rows (S-10), ADMIN only ({@code /api/admin/**}); the contract
 * of the web lane 1-6b ({@code web/src/api/roster-import.ts}):
 * <pre>
 * POST /api/admin/students/import/preview          multipart: file | text, enrolledOn, groupId?, orderRef?, semesterId?
 *      → ImportPreview {suggestionId, version: 1, dryRun: true, mapping, mappingSource RULES|AI|DEMO, confidence,
 *        missingRoles, warnings, bulk[], canApply, …}
 * POST /api/admin/students/import/apply?dryRun=…   {suggestionId, version, overrides[{index, role}], groupId?,
 *      enrolledOn, orderRef?} → ImportPreview (a dry run answers with version + 1; a save needs the latest)
 *      404 ROSTER_IMPORT_EXPIRED · 409 ROSTER_IMPORT_CHANGED · 422 ROSTER_MAPPING_INVALID | ROSTER_IMPORT_INVALID
 * GET  /api/admin/students/import/template.xlsx → the empty template
 * </pre>
 * File problems: 413 {@code ROSTER_FILE_TOO_LARGE}, 422 {@code ROSTER_FORMAT_UNSUPPORTED} (ODS → save as .xlsx),
 * {@code ROSTER_FILE_UNREADABLE}, {@code ROSTER_EMPTY}; 400 with {@code errors[]} for the form fields.
 */
@RestController
@RequestMapping("/api/admin/students/import")
class AdminStudentImportController {

    private static final MediaType XLSX =
            MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");

    private final RosterImportService imports;
    private final RosterTemplate template;
    private final CurrentUserService currentUser;

    AdminStudentImportController(RosterImportService imports, RosterTemplate template, CurrentUserService currentUser) {
        this.imports = imports;
        this.template = template;
        this.currentUser = currentUser;
    }

    @PostMapping(path = "/preview", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    ImportPreview preview(@RequestPart(name = "file", required = false) MultipartFile file,
                          @RequestParam(required = false) String text,
                          @RequestParam(required = false) LocalDate enrolledOn,
                          @RequestParam(required = false) UUID groupId,
                          @RequestParam(required = false) UUID semesterId,
                          @RequestParam(required = false) String orderRef) throws IOException {
        if (file != null && file.getSize() > RosterImportLimits.MAX_FILE_BYTES) {
            throw RosterImportException.tooLarge(RosterImportLimits.MAX_FILE_BYTES);
        }
        byte[] content = file == null || file.isEmpty() ? null : file.getBytes();
        if (file != null && file.isEmpty() && (text == null || text.isBlank())) {
            throw RosterImportException.empty();
        }
        return imports.preview(content, text, new PreviewParams(groupId, enrolledOn, semesterId, blankToNull(orderRef)),
                currentUser.require().id());
    }

    @PostMapping("/apply")
    ImportPreview apply(@RequestParam(defaultValue = "false") boolean dryRun,
                        @Valid @RequestBody ApplyRequest request) {
        return imports.apply(request, dryRun, currentUser.require().id());
    }

    @GetMapping("/template.xlsx")
    ResponseEntity<byte[]> template() {
        return ResponseEntity.ok()
                .contentType(XLSX)
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename("Шаблон списку групи.xlsx", StandardCharsets.UTF_8).build().toString())
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(template.xlsx());
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.strip();
    }
}
