package ua.vtc.rozklad.core.timetable.internal.generation;

import java.time.Clock;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.contracts.GenerationStatus;
import ua.vtc.rozklad.contracts.events.EventEnvelope;
import ua.vtc.rozklad.contracts.events.GenerationCancelRequested;
import ua.vtc.rozklad.contracts.events.GenerationRequested;
import ua.vtc.rozklad.contracts.events.GenerationWeights;
import ua.vtc.rozklad.core.calendar.SemesterRepository;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.StudentGroupRepository;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.ConflictException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.security.Roles;
import ua.vtc.rozklad.core.shared.sse.SseAfterCommit;
import ua.vtc.rozklad.core.shared.sse.SseEventTypes;
import ua.vtc.rozklad.core.timetable.GenerationJob;
import ua.vtc.rozklad.core.timetable.GenerationJobRepository;
import ua.vtc.rozklad.core.timetable.TimetableVersion;
import ua.vtc.rozklad.core.timetable.TimetableVersionRepository;
import ua.vtc.rozklad.core.timetable.internal.version.LessonReferenceValidator;

/**
 * Starts, lists and cancels timetable generation. The request goes to the scheduler as
 * {@code generation.requested} through the transactional outbox, so a job is never stored without
 * its request (or the other way round).
 */
@Service
public class GenerationService {

    static final Set<GenerationStatus> ACTIVE = Set.of(GenerationStatus.QUEUED, GenerationStatus.RUNNING);
    static final String EMPTY_SCOPE = "GENERATION_EMPTY_SCOPE";
    static final String BASE_VERSION_MISMATCH = "GENERATION_BASE_VERSION_MISMATCH";

    private final GenerationJobRepository jobs;
    private final SemesterRepository semesters;
    private final StudentGroupRepository groups;
    private final TimetableVersionRepository versions;
    private final ProblemSnapshotBuilder snapshotBuilder;
    private final GenerationJobMapper mapper;
    private final ApplicationEventPublisher events;
    private final SseAfterCommit sse;
    private final Clock clock;

    GenerationService(GenerationJobRepository jobs, SemesterRepository semesters, StudentGroupRepository groups,
                      TimetableVersionRepository versions, ProblemSnapshotBuilder snapshotBuilder,
                      GenerationJobMapper mapper, ApplicationEventPublisher events, SseAfterCommit sse, Clock clock) {
        this.jobs = jobs;
        this.semesters = semesters;
        this.groups = groups;
        this.versions = versions;
        this.snapshotBuilder = snapshotBuilder;
        this.mapper = mapper;
        this.events = events;
        this.sse = sse;
        this.clock = clock;
    }

    /**
     * Starts a job; {@code timeLimitSeconds == null} is auto mode (the scheduler stops when it stops improving).
     * Without {@code baseVersionId} the base is the published version, unless {@code fromScratch}: then the scope
     * has no base at all (the job's {@code baseVersionId} stays null) and only the groups outside it keep their
     * published lessons.
     */
    @Transactional
    public GenerationJobDto start(GenerationRequestCommand command, String actor) {
        if (command.fromScratch() && command.baseVersionId() != null) {
            throw new BusinessRuleException(BASE_VERSION_MISMATCH,
                    "Генерація з навантаження не має базової версії: приберіть базову версію або вимкніть «з навантаження».");
        }
        if (!semesters.existsById(command.semesterId())) {
            throw new BusinessRuleException(LessonReferenceValidator.REFERENCE_NOT_FOUND,
                    NotFoundException.of("Семестр", command.semesterId()).getMessage());
        }
        if (jobs.existsBySemesterIdAndStatusIn(command.semesterId(), ACTIVE)) {
            throw activeJobConflict();
        }
        // «без базової»: вибрані групи — лише з навантаження, а групи поза вибором стоять, як в опублікованій
        TimetableVersion base = command.fromScratch() ? null : baseVersion(command);
        TimetableVersion context = command.fromScratch()
                ? versions.findPublished(command.semesterId()).orElse(null) : base;
        List<StudentGroup> scope = scope(command);
        ProblemSnapshotBuilder.Built built = snapshotBuilder.build(command.semesterId(), scope, base, context);
        // B9: навантаження, що не вміщується в сітку, не відправляємо — розв'язувач марно відпрацював би весь ліміт
        LoadFitCheck.check(built.snapshot()).throwIfAny();
        GenerationWeights weights = command.weights() == null ? GenerationWeights.DEFAULT : command.weights();

        GenerationJob job = new GenerationJob(command.semesterId(), params(command, scope, base, weights), actor);
        job.setBaseVersionId(base == null ? null : base.getId());
        job.setPlan(mapper.json(built.plan()));
        try {
            jobs.saveAndFlush(job);
        } catch (DataIntegrityViolationException concurrentStart) {
            // частковий унікальний індекс: дві генерації семестру стартували одночасно
            throw activeJobConflict();
        }
        events.publishEvent(new GenerationRequested(EventEnvelope.create(clock), job.getId(), command.semesterId(),
                command.timeLimitSeconds(), weights, built.snapshot()));
        return mapper.toDto(job);
    }

    @Transactional(readOnly = true)
    public List<GenerationJobDto> list(UUID semesterId) {
        List<GenerationJob> found = semesterId == null ? jobs.findTop50ByOrderByCreatedAtDesc()
                : jobs.findAllBySemesterIdOrderByCreatedAtDesc(semesterId);
        return mapper.toDtos(found);
    }

    @Transactional(readOnly = true)
    public GenerationJobDto get(UUID jobId) {
        return mapper.toDto(jobs.findById(jobId).orElseThrow(() -> NotFoundException.of("Задачу генерації", jobId)));
    }

    /**
     * «Зупинити». The scheduler is told to stop. A queued job has no timetable yet and is cancelled at once (its
     * later results are ignored). A running job stays active with {@code stopRequested} until the scheduler returns
     * its best timetable so far, which becomes a draft (SOLVED, stop reason STOPPED); the watchdog fails it if that
     * never comes. Stopping a stopped or cancelled job again is a no-op; a finished job cannot be stopped.
     */
    @Transactional
    public GenerationJobDto cancel(UUID jobId) {
        GenerationJob job = jobs.findByIdForUpdate(jobId)
                .orElseThrow(() -> NotFoundException.of("Задачу генерації", jobId));
        if (job.getStatus() == GenerationStatus.CANCELLED || job.getStopRequestedAt() != null) {
            return mapper.toDto(job);
        }
        if (!job.isActive()) {
            throw new ConflictException("Генерацію вже завершено: зупинити її не можна.");
        }
        events.publishEvent(new GenerationCancelRequested(EventEnvelope.create(clock), jobId));
        if (job.getStatus() == GenerationStatus.RUNNING) {
            job.requestStop(clock.instant());
            return mapper.toDto(job);
        }
        job.finish(GenerationStatus.CANCELLED, clock.instant(), null);
        GenerationJobDto dto = mapper.toDto(job);
        sse.sendToAnyRole(Roles.OFFICE, SseEventTypes.GENERATION_COMPLETED, dto);
        return dto;
    }

    private TimetableVersion baseVersion(GenerationRequestCommand command) {
        if (command.baseVersionId() == null) {
            return versions.findPublished(command.semesterId()).orElse(null);
        }
        TimetableVersion base = versions.findById(command.baseVersionId()).orElseThrow(() -> new BusinessRuleException(
                LessonReferenceValidator.REFERENCE_NOT_FOUND,
                NotFoundException.of("Версію розкладу", command.baseVersionId()).getMessage()));
        if (!base.getSemesterId().equals(command.semesterId())) {
            throw new BusinessRuleException(BASE_VERSION_MISMATCH, "Базова версія належить іншому семестру.");
        }
        return base;
    }

    /** Groups to generate: the listed ones plus active groups of the listed courses; all active by default. */
    private List<StudentGroup> scope(GenerationRequestCommand command) {
        Map<UUID, StudentGroup> scope = new LinkedHashMap<>();
        if (!command.groupIds().isEmpty()) {
            List<StudentGroup> listed = groups.findAllById(command.groupIds());
            if (listed.size() != Set.copyOf(command.groupIds()).size()) {
                Set<UUID> found = listed.stream().map(StudentGroup::getId).collect(Collectors.toSet());
                UUID missing = command.groupIds().stream().filter(id -> !found.contains(id)).findFirst().orElseThrow();
                throw new BusinessRuleException(LessonReferenceValidator.REFERENCE_NOT_FOUND,
                        NotFoundException.of("Групу", missing).getMessage());
            }
            listed.forEach(group -> scope.put(group.getId(), group));
        }
        List<StudentGroup> active = groups.findAllByActiveTrueOrderByCourseAscCodeAsc();
        if (!command.courses().isEmpty()) {
            active.stream().filter(group -> command.courses().contains(group.getCourse()))
                    .forEach(group -> scope.putIfAbsent(group.getId(), group));
        }
        if (command.groupIds().isEmpty() && command.courses().isEmpty()) {
            active.forEach(group -> scope.put(group.getId(), group));
        }
        if (scope.isEmpty()) {
            throw new BusinessRuleException(EMPTY_SCOPE, "Немає груп для генерації: перевірте вибрані групи й курси.");
        }
        return new ArrayList<>(scope.values());
    }

    private ObjectNode params(GenerationRequestCommand command, Collection<StudentGroup> scope, TimetableVersion base,
                              GenerationWeights weights) {
        ObjectNode params = (ObjectNode) mapper.json(Map.of("weights", weights));
        // без ліміту — автоматичний режим: поле відсутнє, як і в generation.requested
        if (command.timeLimitSeconds() != null) {
            params.put("timeLimitSeconds", command.timeLimitSeconds());
        }
        params.set("scope", mapper.json(Map.of("groupIds", command.groupIds(), "courses", command.courses())));
        params.set("groupIds", mapper.json(scope.stream().map(StudentGroup::getId).toList()));
        if (base != null) {
            params.put("baseVersionId", base.getId().toString());
        }
        if (command.fromScratch()) {
            params.put("fromScratch", true);
        }
        return params;
    }

    private static ConflictException activeJobConflict() {
        return new ConflictException("Для цього семестру вже виконується генерація: дочекайтеся її або скасуйте.");
    }
}
