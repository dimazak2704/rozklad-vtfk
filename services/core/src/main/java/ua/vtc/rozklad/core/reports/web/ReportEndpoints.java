package ua.vtc.rozklad.core.reports.web;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.servlet.support.ServletUriComponentsBuilder;
import ua.vtc.rozklad.core.reports.ReportChannel;
import ua.vtc.rozklad.core.reports.internal.DocumentJobService;
import ua.vtc.rozklad.core.reports.internal.DocumentJobService.DownloadedFile;
import ua.vtc.rozklad.core.reports.internal.DocumentJobService.PreviewPage;
import ua.vtc.rozklad.core.reports.internal.DocumentJobService.Submission;
import ua.vtc.rozklad.core.reports.internal.ReportDtos.CatalogEntryDto;
import ua.vtc.rozklad.core.reports.internal.ReportDtos.JobDto;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * The same five endpoints under each channel's prefix (admin, staff, student):
 * <ul>
 *   <li>{@code GET catalog} — the report kinds of the channel;</li>
 *   <li>{@code POST {kind}?format=docx|xlsx|pdf} with a JSON object of parameters — 200 with the file and
 *       {@value #JOB_ID_HEADER} (small reports) or 202 with the job and {@code Location} (background jobs);</li>
 *   <li>{@code GET jobs/{id}} — the job; {@code GET jobs/{id}/file} — the document;
 *       {@code GET jobs/{id}/preview.png?page=1} — one page as PNG with {@value #PAGE_COUNT_HEADER}.</li>
 * </ul>
 * Files are personal data: {@code Cache-Control: no-store}, and a job is visible only to the account that asked for
 * it, through the same channel.
 */
abstract class ReportEndpoints {

    /** Id of the job a synchronous file was stored as (for the preview). */
    static final String JOB_ID_HEADER = "X-Report-Job-Id";
    static final String PAGE_COUNT_HEADER = "X-Page-Count";

    private final DocumentJobService jobs;
    private final ReportChannel channel;

    ReportEndpoints(DocumentJobService jobs, ReportChannel channel) {
        this.jobs = jobs;
        this.channel = channel;
    }

    @GetMapping("/catalog")
    List<CatalogEntryDto> catalog() {
        return jobs.catalog(channel);
    }

    @PostMapping("/{kind}")
    ResponseEntity<?> create(@PathVariable String kind, @RequestParam String format,
                             @RequestBody(required = false) Map<String, String> params, CurrentUser user) {
        Submission submission = jobs.submit(channel, user, kind, format, params);
        UUID id = submission.job().id();
        if (submission.ready()) {
            return file(submission.file()).header(JOB_ID_HEADER, id.toString()).body(submission.file().content());
        }
        URI location = ServletUriComponentsBuilder.fromCurrentContextPath()
                .path(jobsPath()).path("/{id}").buildAndExpand(id).toUri();
        return ResponseEntity.status(HttpStatus.ACCEPTED).location(location).body(submission.job());
    }

    @GetMapping("/jobs/{id}")
    ResponseEntity<JobDto> job(@PathVariable UUID id, CurrentUser user) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(jobs.job(channel, user, id));
    }

    @GetMapping("/jobs/{id}/file")
    ResponseEntity<byte[]> download(@PathVariable UUID id, CurrentUser user) {
        DownloadedFile file = jobs.file(channel, user, id);
        return file(file).body(file.content());
    }

    @GetMapping("/jobs/{id}/preview.png")
    ResponseEntity<byte[]> preview(@PathVariable UUID id, @RequestParam(defaultValue = "1") int page,
                                   CurrentUser user) {
        PreviewPage preview = jobs.preview(channel, user, id, page);
        return ResponseEntity.ok()
                .contentType(MediaType.IMAGE_PNG)
                .cacheControl(CacheControl.noStore())
                .header(PAGE_COUNT_HEADER, String.valueOf(preview.pageCount()))
                .body(preview.png());
    }

    /** The prefix of this channel's jobs, for {@code Location}. */
    abstract String jobsPath();

    private static ResponseEntity.BodyBuilder file(DownloadedFile file) {
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(file.mediaType()))
                .contentLength(file.content().length)
                .cacheControl(CacheControl.noStore())
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(file.fileName(), StandardCharsets.UTF_8).build().toString());
    }
}
