package ua.vtc.rozklad.core.reports.internal;

import jakarta.annotation.PreDestroy;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.reports.ReportBuilder;
import ua.vtc.rozklad.core.reports.ReportChannel;
import ua.vtc.rozklad.core.reports.ReportContext;
import ua.vtc.rozklad.core.reports.ReportDefinition;
import ua.vtc.rozklad.core.reports.ReportFormat;
import ua.vtc.rozklad.core.reports.ReportJob;
import ua.vtc.rozklad.core.reports.ReportJobStatus;
import ua.vtc.rozklad.core.reports.ReportJobView;
import ua.vtc.rozklad.core.reports.ReportKind;
import ua.vtc.rozklad.core.reports.ReportParams;
import ua.vtc.rozklad.core.reports.ReportTarget;
import ua.vtc.rozklad.core.reports.internal.ReportDtos.CatalogEntryDto;
import ua.vtc.rozklad.core.reports.internal.ReportDtos.JobDto;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;
import ua.vtc.rozklad.core.shared.sse.SseAfterCommit;
import ua.vtc.rozklad.core.shared.sse.SseEventTypes;

/**
 * Builds documents on request and keeps them as jobs (ROADMAP 0b-4b, DEC-42).
 * <ul>
 *   <li>A small report ({@link ReportDefinition#async()} {@code false}) is built while the request waits and
 *       answered with the file (200); it is stored as a DONE job too, so its pages can be previewed.</li>
 *   <li>A large one becomes a PENDING job (202) built by a bounded pool of {@code app.reports.workers} threads
 *       with a queue of {@code app.reports.queue-capacity}; a full queue is 503 {@code REPORT_QUEUE_FULL}. When
 *       the job is DONE or FAILED its requester gets the SSE event {@code documents.ready {jobId}}.</li>
 * </ul>
 * A job is read back only by the account that asked for it, through the channel it was asked in, and the access
 * rule is checked again on every read (404 for anything else, never «exists but not yours»).
 * <p>
 * The watchdog fails only jobs this process does not hold: a job waiting in the live queue or being built here is
 * never stale, however long it takes. Core runs as one instance, so a job it does not hold was left by a
 * previous process.
 */
@Service
public class DocumentJobService {

    private static final Logger log = LoggerFactory.getLogger(DocumentJobService.class);

    private final ReportCatalogService catalog;
    private final ReportAccess access;
    private final DocumentRenderer renderer;
    private final DocumentStore store;
    private final PdfClient pdf;
    private final SseAfterCommit sse;
    private final ReportsProperties properties;
    private final Clock clock;
    private final ThreadPoolExecutor workers;
    /** Ids of jobs queued in or running on {@link #workers} of this process. */
    private final Set<UUID> owned = ConcurrentHashMap.newKeySet();

    public DocumentJobService(ReportCatalogService catalog, ReportAccess access, DocumentRenderer renderer,
                              DocumentStore store, PdfClient pdf, SseAfterCommit sse, ReportsProperties properties,
                              Clock clock) {
        this.catalog = catalog;
        this.access = access;
        this.renderer = renderer;
        this.store = store;
        this.pdf = pdf;
        this.sse = sse;
        this.properties = properties;
        this.clock = clock;
        AtomicInteger number = new AtomicInteger();
        this.workers = new ThreadPoolExecutor(properties.workers(), properties.workers(), 0, TimeUnit.MILLISECONDS,
                new ArrayBlockingQueue<>(properties.queueCapacity()), task -> {
                    Thread thread = new Thread(task, "report-worker-" + number.incrementAndGet());
                    thread.setDaemon(true);
                    return thread;
                });
    }

    @PreDestroy
    void shutdown() {
        // незавершені завдання позначить сторож після перезапуску (REPORT_INTERRUPTED)
        workers.shutdownNow();
    }

    public List<CatalogEntryDto> catalog(ReportChannel channel) {
        return catalog.availableIn(channel).stream().map(CatalogEntryDto::of).toList();
    }

    /**
     * Asks for a report.
     *
     * @param formatText {@code docx|xlsx|pdf}
     * @param raw        the JSON body: parameter name → value
     */
    public Submission submit(ReportChannel channel, CurrentUser user, String kind, String formatText,
                             Map<String, String> raw) {
        ReportBuilder builder = catalog.builder(kind, channel);
        ReportDefinition definition = builder.definition();
        ReportFormat format = ReportFormat.parse(formatText).orElseThrow(() ->
                FieldValidationException.of("format", "Формат має бути docx, xlsx або pdf."));
        if (!definition.supports(format)) {
            throw ReportProblems.formatNotSupported(definition.title(), String.join(", ",
                    definition.formats().stream().map(ReportFormat::extension).toList()));
        }
        if (user.id() == null) {
            throw ReportProblems.forbidden(ReportAccess.ADMIN_ONLY);
        }
        UUID studentId = channel == ReportChannel.STUDENT ? access.requireStudentId(user) : null;
        ReportContext context = new ReportContext(channel, user.id(), user.username(), studentId,
                LocalDate.now(clock));
        ReportParams params = builder.normalize(ReportParams.parse(definition.params(), raw), context);
        ReportTarget target = builder.target(params, context);
        access.check(channel, user, studentId, target);

        ReportJob job = ReportJob.pending(definition.kind(), format, context, target, params, expiry());
        if (!definition.async()) {
            RenderedDocument document = renderer.render(builder, params, context, format);
            job.complete(document.fileName(), document.content(), document.source(), document.pageCount(),
                    document.dataRevision(), clock.instant());
            ReportJob saved = store.save(job);
            return new Submission(jobDto(store.view(saved.getId()).orElseThrow()),
                    new DownloadedFile(document.fileName(), document.mediaType(), document.content()));
        }
        if (workers.getQueue().remainingCapacity() == 0) {
            throw ReportProblems.queueFull();
        }
        UUID id = store.save(job).getId();
        owned.add(id);
        try {
            workers.execute(() -> run(id));
        } catch (RejectedExecutionException full) {
            owned.remove(id);
            store.fail(id, ReportProblems.QUEUE_FULL, "Черга документів заповнена. Спробуйте за хвилину.");
            throw ReportProblems.queueFull();
        }
        return new Submission(jobDto(store.view(id).orElseThrow()), null);
    }

    public JobDto job(ReportChannel channel, CurrentUser user, UUID id) {
        return jobDto(readable(channel, user, id));
    }

    public DownloadedFile file(ReportChannel channel, CurrentUser user, UUID id) {
        ReportJobView job = done(readable(channel, user, id));
        return new DownloadedFile(job.fileName(), job.mediaType(), store.file(id));
    }

    /** The PNG of one page (1-based), rendered once by the converter and then served from the cache. */
    public PreviewPage preview(ReportChannel channel, CurrentUser user, UUID id, int page) {
        if (page < 1 || page > 500) {
            throw FieldValidationException.of("page", "Номер сторінки має бути від 1 до 500.");
        }
        ReportJobView job = done(readable(channel, user, id));
        if (job.pageCount() != null && page > job.pageCount()) {
            throw ReportProblems.pageOutOfRange(job.pageCount());
        }
        Optional<byte[]> cached = store.page(id, page);
        if (cached.isPresent() && job.pageCount() != null) {
            return new PreviewPage(cached.get(), job.pageCount());
        }
        PdfClient.Converted converted = pdf.pageAsPng(store.previewSource(id), page);
        store.savePage(id, page, converted.content(), converted.pageCount());
        return new PreviewPage(converted.content(), converted.pageCount());
    }

    /** Runs a queued job in a worker thread. */
    void run(UUID id) {
        try {
            build(id);
        } finally {
            owned.remove(id);
        }
    }

    private void build(UUID id) {
        Optional<ReportJob> started = store.start(id);
        if (started.isEmpty()) {
            return;
        }
        ReportJob job = started.get();
        try {
            ReportBuilder builder = catalog.builder(job.getKind()).orElseThrow(() ->
                    new IllegalStateException("No builder for the report kind " + job.getKind()));
            ReportParams params = ReportParams.parse(builder.definition().params(), job.getParams());
            ReportContext context = new ReportContext(job.getChannel(), job.getRequestedBy(),
                    job.getRequestedByName(), job.getChannel() == ReportChannel.STUDENT ? job.getTarget().id() : null,
                    LocalDate.ofInstant(job.getCreatedAt(), clock.getZone()));
            RenderedDocument document = renderer.render(builder, params, context, job.getFormat());
            store.complete(id, document).ifPresent(this::announce);
        } catch (ErrorResponseException problem) {
            String code = String.valueOf(problemCode(problem));
            log.warn("Report job {} ({}) failed: {}", id, job.getKind(), code);
            store.fail(id, code, String.valueOf(problem.getBody().getDetail())).ifPresent(this::announce);
        } catch (BusinessRuleException rule) {
            log.warn("Report job {} ({}) refused: {}", id, job.getKind(), rule.getCode());
            store.fail(id, rule.getCode(), rule.getMessage()).ifPresent(this::announce);
        } catch (NotFoundException gone) {
            // група чи викладач зникли між замовленням і формуванням
            log.warn("Report job {} ({}) refers to deleted data", id, job.getKind());
            store.fail(id, ReportProblems.FAILED, gone.getMessage()).ifPresent(this::announce);
        } catch (RuntimeException unexpected) {
            log.error("Report job {} ({}) failed", id, job.getKind(), unexpected);
            store.fail(id, ReportProblems.FAILED, ReportProblems.FAILED_DETAIL).ifPresent(this::announce);
        }
    }

    /** Fails jobs whose worker is gone (a restart while they waited or ran); jobs held here are skipped. */
    void failStale() {
        for (UUID id : store.activeCreatedBefore(clock.instant().minus(properties.staleAfter()))) {
            if (owned.contains(id)) {
                continue;
            }
            store.fail(id, ReportProblems.INTERRUPTED, ReportProblems.INTERRUPTED_DETAIL).ifPresent(job -> {
                log.warn("Report job {} ({}) was interrupted", id, job.getKind());
                announce(job);
            });
        }
    }

    private void announce(ReportJob job) {
        sse.sendToUser(job.getRequestedBy(), SseEventTypes.DOCUMENTS_READY, Map.of("jobId", job.getId()));
    }

    private ReportJobView readable(ReportChannel channel, CurrentUser user, UUID id) {
        ReportJobView job = store.view(id)
                .filter(found -> found.requestedBy().equals(user.id()) && found.channel() == channel)
                .orElseThrow(ReportProblems::jobNotFound);
        UUID studentId = channel == ReportChannel.STUDENT ? access.requireStudentId(user) : null;
        try {
            access.checkRead(channel, user, studentId, job.target());
        } catch (ErrorResponseException | NotFoundException lost) {
            // доступ втрачено після замовлення (інший куратор): документа для цього користувача більше немає
            throw ReportProblems.jobNotFound();
        }
        return job;
    }

    private static ReportJobView done(ReportJobView job) {
        if (job.status() == ReportJobStatus.DONE) {
            return job;
        }
        if (job.status() == ReportJobStatus.FAILED) {
            throw ReportProblems.failedJob(job.errorCode(), job.errorMessage());
        }
        throw ReportProblems.notReady();
    }

    private JobDto jobDto(ReportJobView job) {
        String title = catalog.find(ReportKind.of(job.kind())).map(ReportDefinition::title).orElse(job.kind());
        return JobDto.of(job, title);
    }

    private Instant expiry() {
        return clock.instant().plus(properties.retention());
    }

    static Object problemCode(ErrorResponseException problem) {
        Map<String, Object> extra = problem.getBody().getProperties();
        Object code = extra == null ? null : extra.get("code");
        return code != null ? code : ReportProblems.FAILED;
    }

    /** What a POST answers: the job, and the file when it was built at once. */
    public record Submission(JobDto job, DownloadedFile file) {

        public boolean ready() {
            return file != null;
        }
    }

    public record DownloadedFile(String fileName, String mediaType, byte[] content) {
    }

    public record PreviewPage(byte[] png, int pageCount) {
    }
}
