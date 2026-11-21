package ua.vtc.rozklad.core.reports.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.reports.BuiltReport;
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
import ua.vtc.rozklad.core.reports.ReportScope;
import ua.vtc.rozklad.core.reports.ReportTarget;
import ua.vtc.rozklad.core.reports.internal.DocumentJobService.Submission;
import ua.vtc.rozklad.core.reports.internal.ReportDtos.JobDto;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;
import ua.vtc.rozklad.core.shared.security.Roles;
import ua.vtc.rozklad.core.shared.sse.SseAfterCommit;
import ua.vtc.rozklad.core.shared.sse.SseEventTypes;
import ua.vtc.rozklad.officedocs.ReportDocument;
import ua.vtc.rozklad.officedocs.Title;

/**
 * {@link DocumentJobService} with fake builders and an in-memory store: synchronous files, background jobs to DONE
 * and FAILED with their codes and the {@code documents.ready} event, the full queue, ownership of jobs, PDF and
 * the cached preview.
 */
class DocumentJobServiceTest {

    private static final Instant NOW = Instant.parse("2026-11-20T08:00:00Z");
    private static final CurrentUser ADMIN = new CurrentUser(UUID.randomUUID(), "admin", Set.of(Roles.ADMIN));
    private static final CurrentUser OTHER_ADMIN = new CurrentUser(UUID.randomUUID(), "admin2", Set.of(Roles.ADMIN));

    private final InMemoryStore store = new InMemoryStore();
    private final PdfClient pdf = mock(PdfClient.class);
    private final SseAfterCommit sse = mock(SseAfterCommit.class);
    private final CountDownLatch release = new CountDownLatch(1);
    private final Clock clock = Clock.fixed(NOW, ZoneId.of("Europe/Kyiv"));
    private DocumentJobService service;

    @BeforeEach
    void service() {
        List<ReportBuilder> builders = List.of(
                new FakeBuilder("quick-list", false, ReportFormat.DOCX, null),
                new FakeBuilder("slow-list", true, ReportFormat.DOCX, null),
                new FakeBuilder("refused-list", true, ReportFormat.DOCX,
                        new BusinessRuleException("SEMESTER_OPEN", "Семестр ще не закрито.")),
                new FakeBuilder("broken-list", true, ReportFormat.DOCX, new IllegalStateException("bug")),
                new FakeBuilder("blocking-list", true, ReportFormat.XLSX, null));
        ReportCatalogService catalog = new ReportCatalogService(builders);
        ReportAccess access = new ReportAccess(mock(CatalogQueries.class),
                new StaticListableBeanFactory().getBeanProvider(StudentSelf.class));
        ReportsProperties properties = new ReportsProperties(Duration.ofDays(7), 1, 1, Duration.ofSeconds(5),
                Duration.ofMinutes(15));
        service = new DocumentJobService(catalog, access, new DocumentRenderer(pdf), store, pdf, sse, properties,
                clock);
    }

    @AfterEach
    void stop() {
        release.countDown();
        service.shutdown();
    }

    @Test
    void aSmallReportIsAnsweredWithTheFileAndStoredAsADoneJob() {
        Submission submission = service.submit(ReportChannel.ADMIN, ADMIN, "quick-list", "docx", Map.of());

        assertThat(submission.ready()).isTrue();
        assertThat(submission.file().fileName()).isEqualTo("Список quick-list.docx");
        assertThat(submission.file().mediaType()).isEqualTo(ReportFormat.DOCX.mediaType());
        assertThat(submission.file().content()).startsWith('P', 'K');
        JobDto job = submission.job();
        assertThat(job.status()).isEqualTo(ReportJobStatus.DONE);
        assertThat(job.title()).isEqualTo("Тест quick-list");
        assertThat(job.dataRevision()).isEqualTo("rev-1");
        assertThat(job.expiresAt()).isEqualTo(NOW.plus(Duration.ofDays(7)));
        assertThat(service.file(ReportChannel.ADMIN, ADMIN, job.id()).content())
                .isEqualTo(submission.file().content());
    }

    @Test
    void aBackgroundJobRunsToDoneAndTellsItsRequester() throws Exception {
        Submission submission = service.submit(ReportChannel.ADMIN, ADMIN, "slow-list", "xlsx", Map.of());

        assertThat(submission.ready()).isFalse();
        assertThat(submission.job().status()).isIn(ReportJobStatus.PENDING, ReportJobStatus.RUNNING,
                ReportJobStatus.DONE);
        JobDto done = awaitFinished(submission.job().id());
        assertThat(done.status()).isEqualTo(ReportJobStatus.DONE);
        assertThat(done.fileName()).isEqualTo("Список slow-list.xlsx");
        assertThat(service.file(ReportChannel.ADMIN, ADMIN, done.id()).content()).startsWith('P', 'K');
        verify(sse).sendToUser(ADMIN.id(), SseEventTypes.DOCUMENTS_READY, Map.of("jobId", done.id()));
    }

    @Test
    void aRefusedOrBrokenJobFailsWithItsCodeAndTheFileExplainsWhy() throws Exception {
        UUID refused = service.submit(ReportChannel.ADMIN, ADMIN, "refused-list", "docx", Map.of()).job().id();
        JobDto failed = awaitFinished(refused);
        assertThat(failed.status()).isEqualTo(ReportJobStatus.FAILED);
        assertThat(failed.error().code()).isEqualTo("SEMESTER_OPEN");
        assertThat(failed.error().message()).isEqualTo("Семестр ще не закрито.");

        UUID broken = service.submit(ReportChannel.ADMIN, ADMIN, "broken-list", "docx", Map.of()).job().id();
        JobDto crashed = awaitFinished(broken);
        assertThat(crashed.error().code()).isEqualTo(ReportProblems.FAILED);
        assertThat(crashed.error().message()).doesNotContain("bug");
        assertProblem(() -> service.file(ReportChannel.ADMIN, ADMIN, broken), 500, ReportProblems.FAILED);
        verify(sse, times(2)).sendToUser(eq(ADMIN.id()), eq(SseEventTypes.DOCUMENTS_READY), any());
    }

    @Test
    void aPdfJobWithTheConverterDownFailsAndItsFileIs503() throws Exception {
        when(pdf.toPdf(any())).thenThrow(ReportProblems.converterUnavailable(null));

        assertProblem(() -> service.submit(ReportChannel.ADMIN, ADMIN, "quick-list", "pdf", Map.of()), 503,
                ReportProblems.CONVERTER_UNAVAILABLE);
        assertThat(store.jobs).as("a refused synchronous report stores nothing").isEmpty();

        UUID id = service.submit(ReportChannel.ADMIN, ADMIN, "slow-list", "pdf", Map.of()).job().id();
        assertThat(awaitFinished(id).error().code()).isEqualTo(ReportProblems.CONVERTER_UNAVAILABLE);
        assertProblem(() -> service.file(ReportChannel.ADMIN, ADMIN, id), 503, ReportProblems.CONVERTER_UNAVAILABLE);
    }

    @Test
    void aPdfKeepsItsSourceForThePreviewAndAPageIsRenderedOnce() {
        when(pdf.toPdf(any())).thenReturn(new PdfClient.Converted("%PDF".getBytes(), 2));
        when(pdf.pageAsPng(any(), anyInt())).thenReturn(new PdfClient.Converted(new byte[] {1, 2, 3}, 2));

        UUID id = service.submit(ReportChannel.ADMIN, ADMIN, "quick-list", "pdf", Map.of()).job().id();
        assertThat(service.job(ReportChannel.ADMIN, ADMIN, id).pageCount()).isEqualTo(2);

        DocumentJobService.PreviewPage first = service.preview(ReportChannel.ADMIN, ADMIN, id, 1);
        DocumentJobService.PreviewPage again = service.preview(ReportChannel.ADMIN, ADMIN, id, 1);

        assertThat(first.png()).containsExactly(1, 2, 3);
        assertThat(again.png()).containsExactly(1, 2, 3);
        assertThat(again.pageCount()).isEqualTo(2);
        verify(pdf, times(1)).pageAsPng(any(), eq(1));
        // прев'ю будується з DOCX-джерела, а не з PDF
        verify(pdf).pageAsPng(org.mockito.ArgumentMatchers.argThat(bytes -> bytes[0] == 'P' && bytes[1] == 'K'),
                eq(1));
        assertProblem(() -> service.preview(ReportChannel.ADMIN, ADMIN, id, 3), 422, ReportProblems.PAGE_OUT_OF_RANGE);
        assertThatThrownBy(() -> service.preview(ReportChannel.ADMIN, ADMIN, id, 0))
                .isInstanceOf(FieldValidationException.class);
    }

    @Test
    void aJobIsReadOnlyByItsRequesterThroughItsChannel() {
        UUID id = service.submit(ReportChannel.ADMIN, ADMIN, "quick-list", "docx", Map.of()).job().id();

        assertProblem(() -> service.job(ReportChannel.ADMIN, OTHER_ADMIN, id), 404, ReportProblems.JOB_NOT_FOUND);
        assertProblem(() -> service.file(ReportChannel.STAFF, ADMIN, id), 404, ReportProblems.JOB_NOT_FOUND);
        assertProblem(() -> service.job(ReportChannel.ADMIN, ADMIN, UUID.randomUUID()), 404,
                ReportProblems.JOB_NOT_FOUND);
    }

    @Test
    void anUnfinishedJobIsNotReadyAndAFullQueueIsRefused() throws Exception {
        UUID running = service.submit(ReportChannel.ADMIN, ADMIN, "blocking-list", "xlsx", Map.of()).job().id();
        awaitStatus(running, ReportJobStatus.RUNNING);
        UUID queued = service.submit(ReportChannel.ADMIN, ADMIN, "slow-list", "docx", Map.of()).job().id();

        assertProblem(() -> service.file(ReportChannel.ADMIN, ADMIN, running), 409, ReportProblems.NOT_READY);
        assertProblem(() -> service.submit(ReportChannel.ADMIN, ADMIN, "slow-list", "docx", Map.of()), 503,
                ReportProblems.QUEUE_FULL);

        release.countDown();
        assertThat(awaitFinished(running).status()).isEqualTo(ReportJobStatus.DONE);
        assertThat(awaitFinished(queued).status()).isEqualTo(ReportJobStatus.DONE);
    }

    @Test
    void requestsAreValidatedBeforeAnythingIsBuilt() {
        assertProblem(() -> service.submit(ReportChannel.ADMIN, ADMIN, "no-such", "docx", Map.of()), 404,
                ReportProblems.KIND_NOT_FOUND);
        assertProblem(() -> service.submit(ReportChannel.ADMIN, ADMIN, "../etc", "docx", Map.of()), 404,
                ReportProblems.KIND_NOT_FOUND);
        assertProblem(() -> service.submit(ReportChannel.STUDENT, ADMIN, "quick-list", "docx", Map.of()), 404,
                ReportProblems.KIND_NOT_FOUND);
        assertThatThrownBy(() -> service.submit(ReportChannel.ADMIN, ADMIN, "quick-list", "odt", Map.of()))
                .isInstanceOf(FieldValidationException.class);
        assertProblem(() -> service.submit(ReportChannel.ADMIN, ADMIN, "blocking-list", "docx", Map.of()), 400,
                ReportProblems.FORMAT_NOT_SUPPORTED);
        assertThatThrownBy(() -> service.submit(ReportChannel.ADMIN, ADMIN, "quick-list", "docx", Map.of("x", "1")))
                .isInstanceOf(FieldValidationException.class);
        assertProblem(() -> service.submit(ReportChannel.ADMIN,
                new CurrentUser(UUID.randomUUID(), "t", Set.of(Roles.TEACHER)), "quick-list", "docx", Map.of()),
                403, ReportProblems.FORBIDDEN);
        assertThat(store.jobs).isEmpty();
    }

    @Test
    void theWatchdogFailsJobsLeftByAPreviousProcess() {
        ReportJob orphan = ReportJob.pending(ReportKind.of("slow-list"), ReportFormat.DOCX,
                new ReportContext(ReportChannel.ADMIN, ADMIN.id(), "admin", null, NOW.atZone(clock.getZone())
                        .toLocalDate()), ReportTarget.college(), ReportParams.parse(List.of(), Map.of()),
                NOW.plus(Duration.ofDays(7)));
        store.save(orphan);
        ReflectionTestUtils.setField(orphan, "createdAt", NOW.minus(Duration.ofHours(1)));

        service.failStale();

        JobDto job = service.job(ReportChannel.ADMIN, ADMIN, orphan.getId());
        assertThat(job.status()).isEqualTo(ReportJobStatus.FAILED);
        assertThat(job.error().code()).isEqualTo(ReportProblems.INTERRUPTED);
        verify(sse).sendToUser(ADMIN.id(), SseEventTypes.DOCUMENTS_READY, Map.of("jobId", orphan.getId()));
    }

    @Test
    void theWatchdogLeavesJobsThatWaitOrRunInThisProcess() throws Exception {
        UUID running = service.submit(ReportChannel.ADMIN, ADMIN, "blocking-list", "xlsx", Map.of()).job().id();
        awaitStatus(running, ReportJobStatus.RUNNING);
        UUID queued = service.submit(ReportChannel.ADMIN, ADMIN, "slow-list", "docx", Map.of()).job().id();
        // обидва чекають довше за stale-after, але процес живий і тримає їх
        ReflectionTestUtils.setField(store.jobs.get(running), "createdAt", NOW.minus(Duration.ofHours(1)));
        ReflectionTestUtils.setField(store.jobs.get(queued), "createdAt", NOW.minus(Duration.ofHours(1)));

        service.failStale();

        assertThat(service.job(ReportChannel.ADMIN, ADMIN, running).status()).isEqualTo(ReportJobStatus.RUNNING);
        assertThat(service.job(ReportChannel.ADMIN, ADMIN, queued).status()).isEqualTo(ReportJobStatus.PENDING);
        release.countDown();
        assertThat(awaitFinished(running).status()).isEqualTo(ReportJobStatus.DONE);
        assertThat(awaitFinished(queued).status()).isEqualTo(ReportJobStatus.DONE);
        // після завершення сторож їх уже не чіпає: вони не активні
        service.failStale();
        assertThat(service.job(ReportChannel.ADMIN, ADMIN, queued).status()).isEqualTo(ReportJobStatus.DONE);
    }

    private JobDto awaitFinished(UUID id) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (System.nanoTime() < deadline) {
            JobDto job = service.job(ReportChannel.ADMIN, ADMIN, id);
            if (job.status().finished()) {
                return job;
            }
            Thread.sleep(10);
        }
        throw new AssertionError("job " + id + " did not finish");
    }

    private void awaitStatus(UUID id, ReportJobStatus status) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (System.nanoTime() < deadline) {
            if (service.job(ReportChannel.ADMIN, ADMIN, id).status() == status) {
                return;
            }
            Thread.sleep(10);
        }
        throw new AssertionError("job " + id + " never became " + status);
    }

    private static void assertProblem(org.assertj.core.api.ThrowableAssert.ThrowingCallable call, int status,
                                      String code) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ErrorResponseException.class, e -> {
            assertThat(e.getStatusCode().value()).isEqualTo(status);
            assertThat(e.getBody().getProperties()).containsEntry("code", code);
        });
    }

    /** A college-wide report of one title line; {@code failure} is thrown by {@link #build}. */
    private final class FakeBuilder implements ReportBuilder {

        private final ReportDefinition definition;
        private final RuntimeException failure;

        FakeBuilder(String kind, boolean async, ReportFormat pdfSource, RuntimeException failure) {
            List<ReportFormat> formats = pdfSource == ReportFormat.XLSX ? List.of(ReportFormat.XLSX)
                    : List.of(ReportFormat.DOCX, ReportFormat.XLSX, ReportFormat.PDF);
            this.definition = new ReportDefinition(ReportKind.of(kind), "Тест " + kind, "Опис.", ReportScope.COLLEGE,
                    formats, List.of(), Set.of(ReportChannel.ADMIN, ReportChannel.STAFF), async, pdfSource);
            this.failure = failure;
        }

        @Override
        public ReportDefinition definition() {
            return definition;
        }

        @Override
        public ReportTarget target(ReportParams params, ReportContext context) {
            return ReportTarget.college();
        }

        @Override
        public BuiltReport build(ReportParams params, ReportContext context) {
            if (failure != null) {
                throw failure;
            }
            if (definition.kind().code().equals("blocking-list")) {
                try {
                    release.await(10, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
            ReportDocument document = ReportDocument.builder("Тест").title(Title.of("ТЕСТ")).build();
            return new BuiltReport(document, "Список " + definition.kind().code(), "rev-1");
        }
    }

    /** {@link DocumentStore} on maps, with the audit timestamp the database would set. */
    private static final class InMemoryStore extends DocumentStore {

        final Map<UUID, ReportJob> jobs = new ConcurrentHashMap<>();
        final Map<String, byte[]> pages = new ConcurrentHashMap<>();
        final List<UUID> order = new ArrayList<>();

        InMemoryStore() {
            super(null, null, Clock.fixed(NOW, ZoneId.of("Europe/Kyiv")));
        }

        @Override
        public synchronized ReportJob save(ReportJob job) {
            if (job.getCreatedAt() == null) {
                ReflectionTestUtils.setField(job, "createdAt", NOW);
            }
            jobs.put(job.getId(), job);
            order.add(job.getId());
            return job;
        }

        @Override
        public synchronized Optional<ReportJob> start(UUID id) {
            return Optional.ofNullable(jobs.get(id)).filter(job -> job.getStatus() == ReportJobStatus.PENDING)
                    .map(job -> {
                        job.start(NOW);
                        return job;
                    });
        }

        @Override
        public synchronized Optional<ReportJob> complete(UUID id, RenderedDocument document) {
            return Optional.ofNullable(jobs.get(id)).filter(job -> !job.getStatus().finished()).map(job -> {
                job.complete(document.fileName(), document.content(), document.source(), document.pageCount(),
                        document.dataRevision(), NOW);
                return job;
            });
        }

        @Override
        public synchronized Optional<ReportJob> fail(UUID id, String code, String message) {
            return Optional.ofNullable(jobs.get(id)).filter(job -> !job.getStatus().finished()).map(job -> {
                job.fail(code, message, NOW);
                return job;
            });
        }

        @Override
        public synchronized Optional<ReportJobView> view(UUID id) {
            return Optional.ofNullable(jobs.get(id)).map(job -> new ReportJobView(job.getId(), job.getKind().code(),
                    job.getFormat(), job.getChannel(), job.getStatus(), job.getRequestedBy(), job.getTarget().scope(),
                    job.getTarget().id(), job.getDataRevision(), job.getFileName(),
                    job.getStatus() == ReportJobStatus.DONE ? job.getFormat().mediaType() : null,
                    (Integer) ReflectionTestUtils.getField(job, "sizeBytes"), job.getPageCount(),
                    ReflectionTestUtils.getField(job, "sourceFile") != null, job.getErrorCode(),
                    job.getErrorMessage(), job.getCreatedAt(), job.getStartedAt(), job.getFinishedAt(),
                    job.getExpiresAt()));
        }

        @Override
        public synchronized byte[] file(UUID id) {
            return (byte[]) ReflectionTestUtils.getField(jobs.get(id), "file");
        }

        @Override
        public synchronized byte[] previewSource(UUID id) {
            Object source = ReflectionTestUtils.getField(jobs.get(id), "sourceFile");
            return source != null ? (byte[]) source : file(id);
        }

        @Override
        public Optional<byte[]> page(UUID id, int page) {
            return Optional.ofNullable(pages.get(id + "/" + page));
        }

        @Override
        public synchronized void savePage(UUID id, int page, byte[] png, int pageCount) {
            pages.putIfAbsent(id + "/" + page, png);
            ReflectionTestUtils.setField(jobs.get(id), "pageCount", pageCount);
        }

        @Override
        public synchronized List<UUID> activeCreatedBefore(Instant before) {
            return jobs.values().stream().filter(job -> !job.getStatus().finished())
                    .filter(job -> job.getCreatedAt().isBefore(before)).map(ReportJob::getId).toList();
        }
    }
}
