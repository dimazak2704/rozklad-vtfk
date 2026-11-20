package ua.vtc.rozklad.core.reports.internal;

import java.time.Clock;
import java.time.Instant;
import java.util.EnumSet;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.reports.ReportJob;
import ua.vtc.rozklad.core.reports.ReportJobPageRepository;
import ua.vtc.rozklad.core.reports.ReportJobRepository;
import ua.vtc.rozklad.core.reports.ReportJobStatus;
import ua.vtc.rozklad.core.reports.ReportJobView;

/**
 * Keeps generated documents in PostgreSQL (DEC-42): the job row with its file as {@code bytea}, and the PNG pages
 * of its preview. Every method is its own short transaction; building a document never holds one open.
 */
@Component
public class DocumentStore {

    private final ReportJobRepository jobs;
    private final ReportJobPageRepository pages;
    private final Clock clock;

    public DocumentStore(ReportJobRepository jobs, ReportJobPageRepository pages, Clock clock) {
        this.jobs = jobs;
        this.pages = pages;
        this.clock = clock;
    }

    @Transactional
    public ReportJob save(ReportJob job) {
        return jobs.saveAndFlush(job);
    }

    /** PENDING → RUNNING; empty when the job is gone or was already taken (failed by the watchdog). */
    @Transactional
    public Optional<ReportJob> start(UUID id) {
        return jobs.findById(id).filter(job -> job.getStatus() == ReportJobStatus.PENDING).map(job -> {
            job.start(clock.instant());
            return job;
        });
    }

    @Transactional
    public Optional<ReportJob> complete(UUID id, RenderedDocument document) {
        return jobs.findById(id).filter(job -> !job.getStatus().finished()).map(job -> {
            job.complete(document.fileName(), document.content(), document.source(), document.pageCount(),
                    document.dataRevision(), clock.instant());
            return job;
        });
    }

    /** Fails an unfinished job; empty when it is gone or already finished. */
    @Transactional
    public Optional<ReportJob> fail(UUID id, String code, String message) {
        return jobs.findById(id).filter(job -> !job.getStatus().finished()).map(job -> {
            job.fail(code, message, clock.instant());
            return job;
        });
    }

    @Transactional(readOnly = true)
    public Optional<ReportJobView> view(UUID id) {
        return jobs.findView(id);
    }

    @Transactional(readOnly = true)
    public byte[] file(UUID id) {
        return jobs.findFile(id).orElseThrow(ReportProblems::jobNotFound);
    }

    @Transactional(readOnly = true)
    public byte[] previewSource(UUID id) {
        return jobs.findPreviewSource(id).orElseThrow(ReportProblems::jobNotFound);
    }

    @Transactional(readOnly = true)
    public Optional<byte[]> page(UUID id, int page) {
        return pages.findPng(id, page);
    }

    /** Caches a rendered page and records the document's page count. */
    @Transactional
    public void savePage(UUID id, int page, byte[] png, int pageCount) {
        pages.insertIfAbsent(id, page, png, clock.instant());
        jobs.updatePageCount(id, pageCount);
    }

    @Transactional
    public int deleteExpired() {
        return jobs.deleteExpired(clock.instant());
    }

    @Transactional(readOnly = true)
    public List<UUID> activeCreatedBefore(Instant before) {
        return jobs.findActiveCreatedBefore(EnumSet.of(ReportJobStatus.PENDING, ReportJobStatus.RUNNING), before);
    }
}
