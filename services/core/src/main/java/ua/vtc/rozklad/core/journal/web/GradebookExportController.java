package ua.vtc.rozklad.core.journal.web;

import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.journal.internal.export.GradebookExportService;
import ua.vtc.rozklad.core.journal.internal.export.GradebookExportService.ExportFile;
import ua.vtc.rozklad.core.journal.internal.export.GradebookExportService.Format;

/**
 * Gradebook exports (J-07): {@code GET /api/me/journal/gradebooks/{id}/export.xlsx|.docx|.pdf} and the group's
 * workbook {@code GET /api/me/journal/groups/{groupId}/export.xlsx?semesterId} (owner: own disciplines, curator:
 * the group, admin: all). Each answer is an attachment with an ETag, revalidated by the client
 * ({@code no-cache, private}); a matching {@code If-None-Match} gets 304 without rendering.
 */
@RestController
class GradebookExportController {

    private final GradebookExportService exports;

    GradebookExportController(GradebookExportService exports) {
        this.exports = exports;
    }

    @GetMapping("/api/me/journal/gradebooks/{id}/export.xlsx")
    ResponseEntity<byte[]> xlsx(@PathVariable UUID id,
                                @RequestHeader(name = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch) {
        return send(exports.gradebook(id, Format.XLSX, ifNoneMatch));
    }

    @GetMapping("/api/me/journal/gradebooks/{id}/export.docx")
    ResponseEntity<byte[]> docx(@PathVariable UUID id,
                                @RequestHeader(name = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch) {
        return send(exports.gradebook(id, Format.DOCX, ifNoneMatch));
    }

    @GetMapping("/api/me/journal/gradebooks/{id}/export.pdf")
    ResponseEntity<byte[]> pdf(@PathVariable UUID id,
                               @RequestHeader(name = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch) {
        return send(exports.gradebook(id, Format.PDF, ifNoneMatch));
    }

    @GetMapping("/api/me/journal/groups/{groupId}/export.xlsx")
    ResponseEntity<byte[]> group(@PathVariable UUID groupId, @RequestParam(required = false) UUID semesterId,
                                 @RequestHeader(name = HttpHeaders.IF_NONE_MATCH, required = false)
                                 String ifNoneMatch) {
        return send(exports.group(groupId, semesterId, ifNoneMatch));
    }

    private static ResponseEntity<byte[]> send(ExportFile file) {
        ResponseEntity.BodyBuilder response = ResponseEntity
                .status(file.notModified() ? HttpStatus.NOT_MODIFIED : HttpStatus.OK)
                .eTag(file.etag())
                .cacheControl(CacheControl.noCache().cachePrivate())
                .varyBy(HttpHeaders.AUTHORIZATION);
        if (file.notModified()) {
            return response.build();
        }
        return response
                .header(HttpHeaders.CONTENT_TYPE, file.mediaType())
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(file.fileName(), StandardCharsets.UTF_8).build().toString())
                .body(file.content());
    }
}
