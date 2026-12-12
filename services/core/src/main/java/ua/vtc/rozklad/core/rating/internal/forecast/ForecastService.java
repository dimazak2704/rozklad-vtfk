package ua.vtc.rozklad.core.rating.internal.forecast;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.contingent.CurrentStudent;
import ua.vtc.rozklad.core.contingent.Funding;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.JournalGradeScales;
import ua.vtc.rozklad.core.journal.RatingConversion;
import ua.vtc.rozklad.core.journal.StudentControlPeriod;
import ua.vtc.rozklad.core.journal.StudentGradebook;
import ua.vtc.rozklad.core.journal.StudentJournalQueries;
import ua.vtc.rozklad.core.rating.RatingCalculator;
import ua.vtc.rozklad.core.rating.RatingCandidate;
import ua.vtc.rozklad.core.rating.RatingCandidate.Kind;
import ua.vtc.rozklad.core.rating.RatingCandidate.Outcome;
import ua.vtc.rozklad.core.rating.RatingCoefficients;
import ua.vtc.rozklad.core.rating.RatingQueries;
import ua.vtc.rozklad.core.rating.RatingResult.Exclusion;
import ua.vtc.rozklad.core.rating.RatingResult.Score;
import ua.vtc.rozklad.core.rating.RatingResult.Term;
import ua.vtc.rozklad.core.rating.RatingScheme;
import ua.vtc.rozklad.core.rating.internal.RatingReads;
import ua.vtc.rozklad.core.rating.internal.RatingReads.SemesterRow;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraClaimService;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraProblems;
import ua.vtc.rozklad.core.rating.internal.forecast.ForecastDtos.DisciplineForecast;
import ua.vtc.rozklad.core.rating.internal.forecast.ForecastDtos.ExtrasView;
import ua.vtc.rozklad.core.rating.internal.forecast.ForecastDtos.ForecastDto;
import ua.vtc.rozklad.core.rating.internal.forecast.ForecastDtos.GradeChange;
import ua.vtc.rozklad.core.rating.internal.forecast.ForecastDtos.PathDto;
import ua.vtc.rozklad.core.rating.internal.forecast.ForecastDtos.SchemeView;
import ua.vtc.rozklad.core.rating.internal.forecast.ForecastDtos.ScoreView;
import ua.vtc.rozklad.core.rating.internal.forecast.ForecastDtos.SemesterView;
import ua.vtc.rozklad.core.rating.internal.forecast.ForecastDtos.SimulationDto;
import ua.vtc.rozklad.core.rating.internal.forecast.ForecastDtos.SimulationRequest;
import ua.vtc.rozklad.core.rating.internal.forecast.ForecastDtos.StepDto;
import ua.vtc.rozklad.core.rating.internal.forecast.Predictions.Prediction;
import ua.vtc.rozklad.core.rating.internal.forecast.Predictions.Source;
import ua.vtc.rozklad.core.shared.error.FieldErrors;

/**
 * «Мій рейтинг» (S-08): the signed-in student's own rating score for a semester as a labelled forecast, and «what
 * if» simulations with the shortest path to a target. Everything is the student's own: the gradebooks come from
 * {@link StudentJournalQueries} (what the student sees, never a classmate's cells), the formula and coefficients
 * from {@link RatingQueries}, approved extra points from the student's claims; the score is
 * {@link RatingCalculator#score}, the same code as the official rating (4-1a), so it agrees with
 * {@code testdata/rating-cases.json}. No other student is read, so no place or line is given here.
 *
 * <p>A transfer during the semester gives two gradebooks of one discipline: the one of the latest group counts.
 * Without a recorded funding the forecast does not judge eligibility (no FUNDING exclusion, {@code funding null}).
 */
@Service
@Transactional(readOnly = true)
public class ForecastService {

    /** The highest extra points a simulation may try. */
    static final BigDecimal MAX_SIMULATED_EXTRA = new BigDecimal("1000");

    private final CurrentStudent currentStudent;
    private final StudentJournalQueries journal;
    private final RatingQueries ratings;
    private final JournalGradeScales scales;
    private final CatalogQueries catalog;
    private final RatingReads reads;
    private final ExtraClaimService claims;
    private final SimulationLimiter limiter;
    private final Clock clock;

    ForecastService(CurrentStudent currentStudent, StudentJournalQueries journal, RatingQueries ratings,
                    JournalGradeScales scales, CatalogQueries catalog, RatingReads reads, ExtraClaimService claims,
                    SimulationLimiter limiter, Clock clock) {
        this.currentStudent = currentStudent;
        this.journal = journal;
        this.ratings = ratings;
        this.scales = scales;
        this.catalog = catalog;
        this.reads = reads;
        this.claims = claims;
        this.limiter = limiter;
        this.clock = clock;
    }

    /**
     * {@code GET /api/student/me/rating?semesterId}.
     *
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException an unknown semester
     * @throws org.springframework.web.ErrorResponseException 422 {@value ExtraProblems#NO_SEMESTER}
     */
    public ForecastDto forecast(UUID semesterId) {
        Basis basis = basis(currentStudent.requireStudentId(), semesterId);
        return evaluate(basis, Map.of(), null).dto();
    }

    /**
     * {@code POST /api/student/me/rating/simulate}.
     *
     * @throws ua.vtc.rozklad.core.shared.error.FieldValidationException 400: a gradebook not in the forecast, a
     *         grade outside its scale, extra points or a target out of range
     * @throws org.springframework.web.ErrorResponseException 429 {@value ExtraProblems#SIMULATION_LIMIT}
     */
    public SimulationDto simulate(SimulationRequest request) {
        UUID studentId = currentStudent.requireStudentId();
        limiter.acquire(studentId);
        Basis basis = basis(studentId, request.semesterId());
        Map<UUID, Integer> grades = validate(request, basis);
        Evaluation evaluation = evaluate(basis, grades, request.extraPoints());
        PathDto path = null;
        if (request.target() != null) {
            ImprovementPath.Path found = ImprovementPath.find(basis.scheme(), basis.conversion(),
                    evaluation.candidate(), request.target());
            Map<UUID, StudentGradebook> byDiscipline = new HashMap<>();
            basis.books().forEach(book -> byDiscipline.put(book.gradebook().disciplineId(), book));
            List<StepDto> steps = found.steps().stream().map(step -> new StepDto(
                    byDiscipline.get(step.disciplineId()).gradebook().id(), discipline(basis, step.disciplineId()),
                    step.scale().name(), step.fromGrade(), step.toGrade())).toList();
            path = new PathDto(request.target(), found.reachable(), found.admitted(), found.blockers(),
                    found.after().total(), steps);
        }
        return new SimulationDto(evaluation.dto(), path);
    }

    private Map<UUID, Integer> validate(SimulationRequest request, Basis basis) {
        Map<UUID, GradeScale> scaleOf = new HashMap<>();
        basis.books().forEach(book -> scaleOf.put(book.gradebook().id(), book.gradebook().gradeScale()));
        FieldErrors errors = new FieldErrors();
        Map<UUID, Integer> grades = new LinkedHashMap<>();
        List<GradeChange> changes = request.grades() == null ? List.of() : request.grades();
        for (int i = 0; i < changes.size(); i++) {
            GradeChange change = changes.get(i);
            GradeScale scale = scaleOf.get(change.gradebookId());
            if (scale == null) {
                errors.add("grades[" + i + "].gradebookId", "Цієї дисципліни немає у вашому прогнозі.");
            } else if (!scale.contains(change.grade())) {
                errors.add("grades[" + i + "].grade", scale.outOfScaleDetail());
            } else if (grades.put(change.gradebookId(), change.grade()) != null) {
                errors.add("grades[" + i + "].gradebookId", "Дисципліну вказано двічі.");
            }
        }
        if (request.extraPoints() != null && (request.extraPoints().signum() < 0
                || request.extraPoints().compareTo(MAX_SIMULATED_EXTRA) > 0)) {
            errors.add("extraPoints", "Додаткові бали — від 0 до 1000.");
        }
        if (request.target() != null && (request.target().signum() < 0
                || request.target().compareTo(basis.scheme().totalCap()) > 0)) {
            errors.add("target", "Ціль — від 0 до %s балів."
                    .formatted(basis.scheme().totalCap().stripTrailingZeros().toPlainString()));
        }
        errors.throwIfAny();
        return grades;
    }

    /** Everything a forecast needs, read once: about ten statements whatever the size of the journal. */
    private Basis basis(UUID studentId, UUID semesterId) {
        SemesterRow semester = (semesterId == null ? reads.activeSemester() : reads.semester(semesterId))
                .orElseThrow(() -> semesterId == null ? ExtraProblems.noSemester() : ExtraProblems.semesterNotFound());
        LocalDate today = LocalDate.now(clock);
        LocalDate asOf = today.isBefore(semester.startsOn()) ? semester.startsOn()
                : today.isAfter(semester.endsOn()) ? semester.endsOn() : today;
        List<StudentGradebook> books = latestPerDiscipline(journal.studentGradebooks(studentId, semester.id()));
        Map<UUID, DisciplineRef> disciplines = books.isEmpty() ? Map.of()
                : catalog.disciplineRefs(books.stream().map(book -> book.gradebook().disciplineId()).toList());
        RatingReads.StudentOn on = reads.studentOn(studentId, asOf);
        UUID cohortGroup = on.groupId() != null ? on.groupId()
                : books.stream().max(Comparator.comparing(StudentGradebook::memberTo))
                .map(book -> book.gradebook().groupId()).orElse(null);
        GroupInfo group = cohortGroup == null ? null : catalog.group(cohortGroup).orElse(null);
        RatingCoefficients coefficients = group == null || group.specialtyId() == null
                ? new RatingCoefficients(semester.id(), new UUID(0, 0), 0, Map.of())
                : ratings.coefficient(semester.id(), group.specialtyId(), group.course());
        return new Basis(studentId, semester, asOf, books, disciplines, coefficients, ratings.scheme(),
                scales.ratingConversion(), on.funding(), claims.totals(studentId, semester.id()));
    }

    private Evaluation evaluate(Basis basis, Map<UUID, Integer> simulated, BigDecimal simulatedExtra) {
        List<Outcome> outcomes = new ArrayList<>();
        Map<UUID, Prediction> predictions = new HashMap<>();
        for (StudentGradebook book : basis.books()) {
            UUID disciplineId = book.gradebook().disciplineId();
            GradeScale scale = book.gradebook().gradeScale();
            Integer tried = simulated.get(book.gradebook().id());
            Prediction prediction = tried != null
                    ? new Prediction(Source.SIMULATED, BigDecimal.valueOf(tried), Kind.GRADE, tried)
                    : Predictions.predict(scale, book.controlPeriods().stream()
                    .map(StudentControlPeriod::value).toList(), book.average(), book.notCertified());
            predictions.put(disciplineId, prediction);
            BigDecimal coefficient = basis.coefficients().of(disciplineId);
            outcomes.add(prediction.kind() == Kind.GRADE
                    ? Outcome.grade(disciplineId, coefficient, prediction.grade(), scale)
                    : Outcome.of(disciplineId, coefficient, prediction.kind()));
        }
        boolean fundingKnown = basis.funding() != null;
        // без запису про фінансування прогноз не судить про допуск за ним: беремо перше допущене джерело
        Funding funding = fundingKnown ? basis.funding() : basis.scheme().admission().fundings().getFirst();
        BigDecimal extra = simulatedExtra != null ? simulatedExtra : basis.totals().approved();
        RatingCandidate candidate = new RatingCandidate(basis.studentId(), funding, outcomes, extra);
        Score score = RatingCalculator.score(basis.scheme(), basis.conversion(), candidate);
        List<Exclusion> exclusions = score.exclusions().stream()
                .filter(exclusion -> fundingKnown || exclusion != Exclusion.FUNDING).toList();

        Map<UUID, Term> terms = new HashMap<>();
        score.terms().forEach(term -> terms.put(term.disciplineId(), term));
        List<DisciplineForecast> disciplines = new ArrayList<>();
        for (StudentGradebook book : basis.books()) {
            UUID disciplineId = book.gradebook().disciplineId();
            Prediction prediction = predictions.get(disciplineId);
            Term term = terms.get(disciplineId);
            GradeScale scale = book.gradebook().gradeScale();
            disciplines.add(new DisciplineForecast(book.gradebook().id(), discipline(basis, disciplineId),
                    scale.name(), scale.min(), scale.max(), prediction.source(), prediction.value(),
                    prediction.kind(), prediction.grade(), term.fivePoint(), term.coefficient(), term.weighted(),
                    term.note()));
        }
        disciplines.sort(Comparator.comparing((DisciplineForecast item) -> item.discipline().name(),
                UkrainianOrder.NATURAL).thenComparing(DisciplineForecast::gradebookId));
        RatingScheme scheme = basis.scheme();
        SemesterRow semester = basis.semester();
        ForecastDto dto = new ForecastDto(
                new SemesterView(semester.id(), semester.name(), semester.startsOn(), semester.endsOn()),
                ForecastDtos.LABEL, basis.asOf(),
                new SchemeView(scheme.academicMax(), scheme.extraCap(), scheme.totalCap(), scheme.decimals()),
                new ScoreView(score.average(), score.academic(), score.extraRaw(), score.extraApplied(),
                        score.total(), exclusions.isEmpty(), exclusions),
                basis.funding(), fundingKnown ? scheme.eligible(basis.funding()) : null,
                new ExtrasView(basis.totals().approved(), basis.totals().pending(), basis.totals().pendingCount()),
                List.copyOf(disciplines));
        return new Evaluation(dto, candidate);
    }

    private static DisciplineRef discipline(Basis basis, UUID disciplineId) {
        DisciplineRef ref = basis.disciplines().get(disciplineId);
        return ref != null ? ref : new DisciplineRef(disciplineId, "?", "Дисципліна", null);
    }

    /** One gradebook per discipline: the one of the latest group (a transfer gives two). */
    static List<StudentGradebook> latestPerDiscipline(List<StudentGradebook> books) {
        Map<UUID, StudentGradebook> latest = new LinkedHashMap<>();
        Comparator<StudentGradebook> later = Comparator.comparing(StudentGradebook::memberTo)
                .thenComparing(StudentGradebook::memberFrom)
                .thenComparing(book -> book.gradebook().id());
        for (StudentGradebook book : books) {
            latest.merge(book.gradebook().disciplineId(), book,
                    (kept, other) -> later.compare(other, kept) > 0 ? other : kept);
        }
        return List.copyOf(latest.values());
    }

    private record Basis(UUID studentId, SemesterRow semester, LocalDate asOf, List<StudentGradebook> books,
                         Map<UUID, DisciplineRef> disciplines, RatingCoefficients coefficients, RatingScheme scheme,
                         RatingConversion conversion, Funding funding, ExtraClaimService.Totals totals) {
    }

    private record Evaluation(ForecastDto dto, RatingCandidate candidate) {
    }
}
