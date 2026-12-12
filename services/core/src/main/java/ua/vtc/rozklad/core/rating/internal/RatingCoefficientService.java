package ua.vtc.rozklad.core.rating.internal;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.calendar.Semester;
import ua.vtc.rozklad.core.calendar.SemesterRepository;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.Specialty;
import ua.vtc.rozklad.core.catalog.SpecialtyRepository;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.journal.GradebookRef;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.rating.RatingCoefficient;
import ua.vtc.rozklad.core.rating.RatingCoefficientRepository;
import ua.vtc.rozklad.core.rating.RatingCoefficients;
import ua.vtc.rozklad.core.rating.internal.RatingDtos.CoefficientChange;
import ua.vtc.rozklad.core.rating.internal.RatingDtos.CoefficientRow;
import ua.vtc.rozklad.core.rating.internal.RatingDtos.CoefficientsDto;
import ua.vtc.rozklad.core.rating.internal.RatingDtos.CoefficientsUpdate;
import ua.vtc.rozklad.core.rating.internal.RatingDtos.SemesterView;
import ua.vtc.rozklad.core.rating.internal.RatingDtos.SpecialtyView;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;

/**
 * Rating coefficients per semester × specialty × course (R-01). The list shows every discipline the cohort has a
 * gradebook of in the semester and every stored one, with 1.0 for those without a row and the coefficient of the
 * latest earlier semester that has any («скопіювати з попереднього»: the client fills the values and PUTs them).
 * A PUT changes only the listed rows, each with its own version (409 {@code RATING_COEFFICIENT_CHANGED} names the
 * discipline); the whole PUT is one transaction.
 */
@Service
@Transactional(readOnly = true)
public class RatingCoefficientService {

    static final BigDecimal MAX = BigDecimal.TEN;
    static final int MAX_DECIMALS = 3;
    static final int MIN_COURSE = 1;
    static final int MAX_COURSE = 6;

    private static final Logger log = LoggerFactory.getLogger(RatingCoefficientService.class);

    private final RatingCoefficientRepository coefficients;
    private final SemesterRepository semesters;
    private final SpecialtyRepository specialties;
    private final CatalogQueries catalog;
    private final JournalQueries journal;

    RatingCoefficientService(RatingCoefficientRepository coefficients, SemesterRepository semesters,
                             SpecialtyRepository specialties, CatalogQueries catalog, JournalQueries journal) {
        this.coefficients = coefficients;
        this.semesters = semesters;
        this.specialties = specialties;
        this.catalog = catalog;
        this.journal = journal;
    }

    /** {@code GET /api/admin/rating/coefficients?semesterId&specialtyId&course}. */
    public CoefficientsDto list(UUID semesterId, UUID specialtyId, int course) {
        Cohort cohort = cohort(semesterId, specialtyId, course);
        return dto(cohort, coefficients.findBySemesterIdAndSpecialtyIdAndCourse(semesterId, specialtyId, course));
    }

    /** {@code PUT /api/admin/rating/coefficients?semesterId&specialtyId&course}. */
    @Transactional
    public CoefficientsDto update(UUID semesterId, UUID specialtyId, int course, CoefficientsUpdate update,
                                  String username) {
        Cohort cohort = cohort(semesterId, specialtyId, course);
        validate(update.rows());
        Map<UUID, RatingCoefficient> stored = new HashMap<>();
        for (RatingCoefficient row : coefficients.findCohortForUpdate(semesterId, specialtyId, course)) {
            stored.put(row.getDisciplineId(), row);
        }
        int changed = 0;
        for (CoefficientChange change : update.rows()) {
            RatingCoefficient row = stored.get(change.disciplineId());
            Long storedVersion = row == null ? null : row.getVersion();
            if (!Objects.equals(storedVersion, change.version())) {
                throw RatingProblems.coefficientChanged(change.disciplineId());
            }
            if (change.coefficient() == null) {
                if (row != null) {
                    coefficients.delete(row);
                    stored.remove(change.disciplineId());
                    changed++;
                }
            } else if (row == null) {
                RatingCoefficient created = new RatingCoefficient(semesterId, specialtyId, course,
                        change.disciplineId(), change.coefficient(), username);
                coefficients.save(created);
                stored.put(change.disciplineId(), created);
                changed++;
            } else if (row.getCoefficient().compareTo(change.coefficient()) != 0) {
                row.change(change.coefficient(), username);
                changed++;
            }
        }
        coefficients.flush();
        log.info("Rating coefficients of semester {}, specialty {}, course {}: {} rows changed by {}", semesterId,
                specialtyId, course, changed, username);
        return dto(cohort, new ArrayList<>(stored.values()));
    }

    /** The coefficients of the cohort for {@code RatingQueries}: one statement, no checks of the ids. */
    public RatingCoefficients coefficients(UUID semesterId, UUID specialtyId, int course) {
        Map<UUID, BigDecimal> stored = coefficients.findBySemesterIdAndSpecialtyIdAndCourse(semesterId, specialtyId,
                course).stream().collect(Collectors.toMap(RatingCoefficient::getDisciplineId,
                RatingCoefficient::getCoefficient));
        return new RatingCoefficients(semesterId, specialtyId, course, stored);
    }

    private Cohort cohort(UUID semesterId, UUID specialtyId, int course) {
        if (course < MIN_COURSE || course > MAX_COURSE) {
            throw FieldValidationException.of("course", "Курс — від %d до %d.".formatted(MIN_COURSE, MAX_COURSE));
        }
        Semester semester = semesters.findById(semesterId)
                .orElseThrow(() -> NotFoundException.of("Семестр", semesterId));
        Specialty specialty = specialties.findById(specialtyId)
                .orElseThrow(() -> NotFoundException.of("Спеціальність", specialtyId));
        List<GroupInfo> groups = catalog.allGroups().stream()
                .filter(group -> group.course() == course && specialtyId.equals(group.specialtyId()))
                .toList();
        return new Cohort(semester, specialty, course, groups);
    }

    private void validate(List<CoefficientChange> rows) {
        FieldErrors errors = new FieldErrors();
        Set<UUID> seen = new HashSet<>();
        for (int i = 0; i < rows.size(); i++) {
            CoefficientChange row = rows.get(i);
            if (!seen.add(row.disciplineId())) {
                errors.add("rows[%d].disciplineId".formatted(i), "Дисципліну вказано двічі.");
            }
            BigDecimal value = row.coefficient();
            if (value != null && (value.signum() <= 0 || value.compareTo(MAX) > 0
                    || value.stripTrailingZeros().scale() > MAX_DECIMALS)) {
                errors.add("rows[%d].coefficient".formatted(i),
                        "Коефіцієнт — число більше 0 і не більше 10, до трьох знаків після коми.");
            }
        }
        Map<UUID, DisciplineRef> known = catalog.disciplineRefs(seen);
        for (int i = 0; i < rows.size(); i++) {
            if (known.get(rows.get(i).disciplineId()) == null) {
                errors.add("rows[%d].disciplineId".formatted(i), "Дисципліну не знайдено.");
            }
        }
        errors.throwIfAny();
    }

    private CoefficientsDto dto(Cohort cohort, List<RatingCoefficient> stored) {
        UUID semesterId = cohort.semester().getId();
        Set<UUID> taught = new LinkedHashSet<>();
        for (GroupInfo group : cohort.groups()) {
            journal.gradebooksOfGroup(group.id(), semesterId).stream().map(GradebookRef::disciplineId)
                    .forEach(taught::add);
        }
        Map<UUID, List<RatingCoefficient>> bySemester = coefficients.otherSemesters(semesterId,
                cohort.specialty().getId(), cohort.course()).stream()
                .collect(Collectors.groupingBy(RatingCoefficient::getSemesterId));
        Optional<Semester> previous = previous(cohort, bySemester.keySet());
        Map<UUID, BigDecimal> previousValues = previous.map(semester -> bySemester.get(semester.getId()).stream()
                        .collect(Collectors.toMap(RatingCoefficient::getDisciplineId,
                                RatingCoefficient::getCoefficient)))
                .orElse(Map.of());
        Map<UUID, RatingCoefficient> byDiscipline = stored.stream()
                .collect(Collectors.toMap(RatingCoefficient::getDisciplineId, Function.identity()));
        Set<UUID> ids = new LinkedHashSet<>(taught);
        ids.addAll(byDiscipline.keySet());
        Map<UUID, DisciplineRef> refs = catalog.disciplineRefs(ids);
        List<CoefficientRow> rows = ids.stream()
                .filter(id -> refs.get(id) != null)
                .map(id -> row(refs.get(id), byDiscipline.get(id), previousValues.get(id), taught.contains(id)))
                .sorted(Comparator.comparing(row -> row.discipline().name(), UkrainianOrder.NATURAL))
                .toList();
        Specialty specialty = cohort.specialty();
        return new CoefficientsDto(view(cohort.semester()),
                new SpecialtyView(specialty.getId(), specialty.getCode(), specialty.getLetters(), specialty.getName()),
                cohort.course(), cohort.groups().stream().map(GroupInfo::ref).toList(),
                previous.map(RatingCoefficientService::view).orElse(null), RatingCoefficients.DEFAULT, rows);
    }

    /** The latest semester before the cohort's with any stored coefficient of the same specialty and course. */
    private Optional<Semester> previous(Cohort cohort, Set<UUID> others) {
        if (others.isEmpty()) {
            return Optional.empty();
        }
        return semesters.findAllById(others).stream()
                .filter(semester -> semester.getStartsOn().isBefore(cohort.semester().getStartsOn()))
                .max(Comparator.comparing(Semester::getStartsOn));
    }

    private static CoefficientRow row(DisciplineRef discipline, RatingCoefficient stored, BigDecimal previous,
                                      boolean taught) {
        if (stored == null) {
            return new CoefficientRow(discipline, RatingCoefficients.DEFAULT, false, null,
                    previous == null ? null : plain(previous), taught, null, null);
        }
        return new CoefficientRow(discipline, plain(stored.getCoefficient()), true, stored.getVersion(),
                previous == null ? null : plain(previous), taught, stored.getUpdatedAt(), stored.getUpdatedBy());
    }

    /** 0.600 from the column is shown as 0.6. */
    private static BigDecimal plain(BigDecimal value) {
        BigDecimal stripped = value.stripTrailingZeros();
        return stripped.scale() < 0 ? stripped.setScale(0) : stripped;
    }

    private static SemesterView view(Semester semester) {
        return new SemesterView(semester.getId(), semester.getName());
    }

    private record Cohort(Semester semester, Specialty specialty, int course, List<GroupInfo> groups) {
    }
}
