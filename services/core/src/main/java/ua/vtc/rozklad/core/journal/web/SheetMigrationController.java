package ua.vtc.rozklad.core.journal.web;

import jakarta.validation.Valid;
import java.io.IOException;
import java.util.List;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.ApplyRequest;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.ApplyResultDto;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.ImportDto;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.PreviewDto;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.UndoRequest;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationDtos.UndoResultDto;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetMigrationService;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetsImportException;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetsWorkbookReader;
import ua.vtc.rozklad.core.identity.CurrentUserService;

/**
 * The Sheets journal migration of one gradebook (A-01), for its owner and ADMIN; the contract of the web wizard
 * (lane 3-5b):
 * <pre>
 * POST /api/me/journal/gradebooks/{id}/migration/preview          multipart: file, sheet?
 *      → PreviewDto {suggestionId, gradebookRevision, columns[], students[], targets[], roster[], cells[], summary,
 *        ai, warnings[]}
 * POST /api/me/journal/gradebooks/{id}/migration/apply?dryRun=true {suggestionId, gradebookRevision, overrides,
 *      overwrite?} → PreviewDto recomputed (nothing written)
 * POST /api/me/journal/gradebooks/{id}/migration/apply            {suggestionId, gradebookRevision, overrides,
 *      overwrite?, reason?} → ApplyResultDto {importId, revision, applied, rejected[], summary}
 * GET  /api/me/journal/gradebooks/{id}/migration/imports          → ImportDto[] (newest first)
 * POST /api/me/journal/gradebooks/{id}/migration/imports/{importId}/undo {reason?} → UndoResultDto
 * </pre>
 * Problems: 413 {@code SHEETS_FILE_TOO_LARGE}; 422 {@code SHEETS_FORMAT_UNSUPPORTED} (ODS → .xlsx),
 * {@code SHEETS_FILE_UNREADABLE}, {@code SHEETS_EMPTY}, {@code SHEETS_LAYOUT_NOT_FOUND},
 * {@code SHEETS_OVERRIDE_INVALID}, {@code SHEETS_NOTHING_TO_APPLY}; 404 {@code SHEETS_PREVIEW_EXPIRED},
 * {@code SHEETS_IMPORT_NOT_FOUND}; 409 {@code SHEETS_REVISION_CHANGED}, {@code SHEETS_IMPORT_ALREADY_UNDONE},
 * {@code SHEETS_UNDO_CONFLICT}; 403 {@code JOURNAL_NOT_OWNER} for anyone but the owner and ADMIN.
 */
@RestController
@RequestMapping("/api/me/journal/gradebooks/{id}/migration")
class SheetMigrationController {

    private final SheetMigrationService migrations;
    private final CurrentUserService currentUser;

    SheetMigrationController(SheetMigrationService migrations, CurrentUserService currentUser) {
        this.migrations = migrations;
        this.currentUser = currentUser;
    }

    @PostMapping(path = "/preview", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    PreviewDto preview(@PathVariable UUID id, @RequestPart(name = "file", required = false) MultipartFile file,
                       @RequestParam(required = false) String sheet) throws IOException {
        if (file != null && file.getSize() > SheetsWorkbookReader.MAX_BYTES) {
            throw SheetsImportException.tooLarge(SheetsWorkbookReader.MAX_BYTES);
        }
        byte[] content = file == null ? null : file.getBytes();
        return migrations.preview(id, content, file == null ? null : file.getOriginalFilename(), sheet,
                currentUser.require().id());
    }

    @PostMapping("/apply")
    Object apply(@PathVariable UUID id, @RequestParam(defaultValue = "false") boolean dryRun,
                 @Valid @RequestBody ApplyRequest request) {
        UUID accountId = currentUser.require().id();
        return dryRun ? migrations.check(id, request, accountId) : applied(id, request, accountId);
    }

    private ApplyResultDto applied(UUID id, ApplyRequest request, UUID accountId) {
        return migrations.apply(id, request, accountId);
    }

    @GetMapping("/imports")
    List<ImportDto> imports(@PathVariable UUID id) {
        return migrations.imports(id);
    }

    @PostMapping("/imports/{importId}/undo")
    UndoResultDto undo(@PathVariable UUID id, @PathVariable UUID importId,
                       @Valid @RequestBody(required = false) UndoRequest request) {
        return migrations.undo(id, importId, request == null ? null : request.reason());
    }
}
