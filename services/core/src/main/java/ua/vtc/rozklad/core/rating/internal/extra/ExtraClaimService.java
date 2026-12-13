package ua.vtc.rozklad.core.rating.internal.extra;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.Limit;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.TeacherInfo;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.CurrentStudent;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.curator.CuratedGroup;
import ua.vtc.rozklad.core.curator.CuratorQueries;
import ua.vtc.rozklad.core.rating.ClaimStatus;
import ua.vtc.rozklad.core.rating.RatingExtraClaim;
import ua.vtc.rozklad.core.rating.RatingExtraClaimRepository;
import ua.vtc.rozklad.core.rating.RatingExtraEvidence;
import ua.vtc.rozklad.core.rating.RatingExtraEvidenceRepository;
import ua.vtc.rozklad.core.rating.RatingExtraEvidenceRepository.EvidenceMeta;
import ua.vtc.rozklad.core.rating.RatingExtraType;
import ua.vtc.rozklad.core.rating.RatingExtraTypeRepository;
import ua.vtc.rozklad.core.rating.internal.RatingReads;
import ua.vtc.rozklad.core.rating.internal.RatingReads.SemesterRow;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.ClaimDto;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.ClaimQueueDto;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.EvidenceDto;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.EvidenceFile;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.MyClaimsDto;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.Saved;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.SemesterView;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.StudentView;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.TypeView;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * Extra-points claims (R-03). A student claims an achievement of an active type with a title, its date and, when
 * the type asks for it, a photo or PDF ({@link EvidenceSanitizer}); the claim counts in the semester its date falls
 * in and is accepted until that semester's last day plus the catalogue's window. The curator of the group the
 * student studies in on the day of the claim (found through {@link CuratorQueries}) approves or rejects it once,
 * with {@code If-Match}; an admin may decide any claim. A claim or file that is not the caller's to see is 404, and
 * nobody decides a claim of their own account.
 */
@Service
@Transactional(readOnly = true)
public class ExtraClaimService {

    /** The curator's queue shows at most this many claims, newest first. */
    static final int QUEUE_LIMIT = 200;
    /**
     * At most this many claims of one student and semester wait for the curator at once: each may carry a 5 MB
     * file, so an endless stream of claims would grow the database and bury the curator's queue.
     */
    static final int OPEN_CLAIMS_MAX = 10;
    /** Who an admin's decision is attributed to (as the curator's views name an admin). */
    static final String ADMIN_ACTOR = "Адміністратор";

    private static final Logger log = LoggerFactory.getLogger(ExtraClaimService.class);

    private final CurrentStudent currentStudent;
    private final RatingExtraClaimRepository claims;
    private final RatingExtraEvidenceRepository evidence;
    private final RatingExtraTypeRepository types;
    private final ExtraTypeService catalogue;
    private final RatingReads reads;
    private final CatalogQueries catalog;
    private final ContingentQueries contingent;
    private final CuratorQueries curators;
    private final Clock clock;

    ExtraClaimService(CurrentStudent currentStudent, RatingExtraClaimRepository claims,
                      RatingExtraEvidenceRepository evidence, RatingExtraTypeRepository types,
                      ExtraTypeService catalogue, RatingReads reads, CatalogQueries catalog,
                      ContingentQueries contingent, CuratorQueries curators, Clock clock) {
        this.currentStudent = currentStudent;
        this.claims = claims;
        this.evidence = evidence;
        this.types = types;
        this.catalogue = catalogue;
        this.reads = reads;
        this.catalog = catalog;
        this.contingent = contingent;
        this.curators = curators;
        this.clock = clock;
    }

    // ---- student ----

    /**
     * {@code POST /api/student/me/rating/claims}.
     *
     * @param file the evidence bytes; {@code null} or empty without a file
     * @throws ua.vtc.rozklad.core.shared.error.FieldValidationException 400 for the form fields
     * @throws org.springframework.web.ErrorResponseException 422 outside a semester, after the deadline, without a
     *         group, with {@link #OPEN_CLAIMS_MAX} claims waiting; 413/422 for the file
     */
    @Transactional
    public Saved submit(UUID typeId, String title, LocalDate achievedOn, byte[] file, String fileName) {
        UUID studentId = currentStudent.requireStudentId();
        LocalDate today = LocalDate.now(clock);
        boolean hasFile = file != null && file.length > 0;
        FieldErrors errors = new FieldErrors();
        RatingExtraType type = typeId == null ? null : types.findById(typeId).filter(RatingExtraType::isActive)
                .orElse(null);
        if (type == null) {
            errors.add("typeId", "Оберіть вид досягнення зі списку.");
        } else if (type.isEvidenceRequired() && !hasFile) {
            errors.add("evidence", "Для цього досягнення додайте фото або PDF підтвердження.");
        }
        String cleanTitle = title == null ? "" : title.strip();
        if (cleanTitle.isEmpty() || cleanTitle.length() > RatingExtraClaim.TITLE_MAX) {
            errors.add("title", "Опишіть досягнення: від 1 до %d символів.".formatted(RatingExtraClaim.TITLE_MAX));
        }
        if (achievedOn == null) {
            errors.add("achievedOn", "Вкажіть дату досягнення.");
        } else if (achievedOn.isAfter(today)) {
            errors.add("achievedOn", "Дата досягнення не може бути в майбутньому.");
        }
        errors.throwIfAny();

        SemesterRow semester = reads.semesterOn(achievedOn).orElseThrow(ExtraProblems::outsideSemester);
        LocalDate lastDay = semester.endsOn().plusDays(catalogue.claimWindowDays());
        if (today.isAfter(lastDay)) {
            throw ExtraProblems.deadlinePassed(lastDay);
        }
        UUID groupId = reads.studentOn(studentId, today).groupId();
        if (groupId == null) {
            throw ExtraProblems.noGroup();
        }
        EvidenceSanitizer.Clean clean = hasFile ? EvidenceSanitizer.clean(file, fileName) : null;
        claims.acquireAdvisoryLock("rating:claims:" + studentId);
        if (claims.countByStudentIdAndSemesterIdAndStatus(studentId, semester.id(), ClaimStatus.SUBMITTED)
                >= OPEN_CLAIMS_MAX) {
            throw ExtraProblems.tooManyOpen(OPEN_CLAIMS_MAX);
        }

        RatingExtraClaim claim = claims.save(new RatingExtraClaim(studentId, groupId, semester.id(), type.getId(),
                type.getPoints(), cleanTitle, achievedOn));
        if (clean != null) {
            evidence.save(new RatingExtraEvidence(claim.getId(), clean.contentType(), clean.fileName(),
                    clean.content(), clock.instant()));
        }
        claims.flush();
        log.info("Extra-points claim {} submitted by student {} (type {}, {} points)", claim.getId(), studentId,
                type.getId(), type.getPoints());
        EvidenceDto attached = clean == null ? null
                : new EvidenceDto(clean.contentType(), clean.fileName(), clean.content().length);
        GroupRef group = catalog.groupRefs(List.of(groupId)).get(groupId);
        return new Saved(ExtraProblems.etag(claim.getVersion()), dto(claim, new TypeView(type.getId(),
                type.getName()), new SemesterView(semester.id(), semester.name()), group, null, attached));
    }

    /** {@code GET /api/student/me/rating/claims}: the student's claims, newest first. */
    public MyClaimsDto mine() {
        UUID studentId = currentStudent.requireStudentId();
        List<RatingExtraClaim> own = claims.findByStudentIdOrderByCreatedAtDescIdDesc(studentId);
        return new MyClaimsDto(dtos(own, false));
    }

    /** {@code GET /api/student/me/rating/claims/{id}/evidence}: only the student's own claim. */
    public EvidenceFile myEvidence(UUID claimId) {
        UUID studentId = currentStudent.requireStudentId();
        claims.findById(claimId).filter(claim -> claim.getStudentId().equals(studentId))
                .orElseThrow(ExtraProblems::claimNotFound);
        return file(claimId);
    }

    // ---- curator ----

    /**
     * {@code GET /api/me/curator/claims?status}: claims of the groups the caller curates (every claim for an
     * admin), newest first, at most {@value #QUEUE_LIMIT}.
     */
    public ClaimQueueDto queue(ClaimStatus status, CurrentUser user) {
        List<RatingExtraClaim> found;
        if (user.isAdmin()) {
            found = status == null ? claims.findAllByOrderByCreatedAtDescIdDesc(Limit.of(QUEUE_LIMIT))
                    : claims.findByStatusOrderByCreatedAtDescIdDesc(status, Limit.of(QUEUE_LIMIT));
        } else {
            Set<UUID> groups = curatedGroups(user);
            if (groups.isEmpty()) {
                return new ClaimQueueDto(List.of(), 0);
            }
            found = status == null ? claims.findByGroupIdInOrderByCreatedAtDescIdDesc(groups, Limit.of(QUEUE_LIMIT))
                    : claims.findByGroupIdInAndStatusOrderByCreatedAtDescIdDesc(groups, status,
                    Limit.of(QUEUE_LIMIT));
        }
        int pending = (int) found.stream().filter(claim -> claim.getStatus() == ClaimStatus.SUBMITTED).count();
        return new ClaimQueueDto(dtos(found, true), pending);
    }

    /**
     * {@code POST /api/me/curator/claims/{id}/approve|reject} with {@code If-Match}.
     *
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException a claim the caller may not decide, or unknown
     * @throws org.springframework.web.ErrorResponseException 428 without {@code If-Match}, 409 already decided or
     *         stale, 403 the caller's own claim
     */
    @Transactional
    public Saved decide(UUID claimId, String ifMatch, ClaimStatus decision, String note, CurrentUser user) {
        long version = ExtraProblems.version(ifMatch);
        RatingExtraClaim claim = claims.findForUpdate(claimId).orElseThrow(ExtraProblems::claimNotFound);
        Optional<TeacherInfo> teacher = teacher(user);
        if (!user.isAdmin() && !curates(teacher, claim.getGroupId())) {
            throw ExtraProblems.claimNotFound();
        }
        if (user.id() != null && contingent.studentByAccount(user.id())
                .filter(student -> student.id().equals(claim.getStudentId())).isPresent()) {
            throw ExtraProblems.selfDecision();
        }
        if (claim.getStatus() != ClaimStatus.SUBMITTED) {
            throw ExtraProblems.claimDecided();
        }
        if (claim.getVersion() != version) {
            throw ExtraProblems.claimChanged();
        }
        String cleanNote = note == null || note.isBlank() ? null : note.strip();
        if (decision == ClaimStatus.REJECTED && cleanNote == null) {
            throw FieldValidationException.of("note", "Вкажіть причину відмови: студент її побачить.");
        }
        if (cleanNote != null && cleanNote.length() > RatingExtraClaim.NOTE_MAX) {
            throw FieldValidationException.of("note",
                    "Коментар — не довше %d символів.".formatted(RatingExtraClaim.NOTE_MAX));
        }
        String actor = teacher.map(TeacherInfo::shortName).orElse(ADMIN_ACTOR);
        claim.decide(decision, cleanNote, actor, user.id(), clock.instant());
        claims.flush();
        log.info("Extra-points claim {} {} by {}", claim.getId(), decision, user.username());
        return new Saved(ExtraProblems.etag(claim.getVersion()), dtos(List.of(claim), true).getFirst());
    }

    /** {@code GET /api/me/curator/claims/{id}/evidence}: the claim's curator or an admin. */
    public EvidenceFile reviewEvidence(UUID claimId, CurrentUser user) {
        RatingExtraClaim claim = claims.findById(claimId).orElseThrow(ExtraProblems::claimNotFound);
        if (!user.isAdmin() && !curates(teacher(user), claim.getGroupId())) {
            throw ExtraProblems.claimNotFound();
        }
        return file(claimId);
    }

    // ---- forecast ----

    /** Approved and pending points of the student in the semester. One statement. */
    public Totals totals(UUID studentId, UUID semesterId) {
        BigDecimal approved = BigDecimal.ZERO;
        BigDecimal pending = BigDecimal.ZERO;
        int pendingCount = 0;
        for (Object[] row : claims.totals(studentId, semesterId)) {
            ClaimStatus status = (ClaimStatus) row[0];
            BigDecimal sum = (BigDecimal) row[1];
            if (status == ClaimStatus.APPROVED) {
                approved = sum;
            } else if (status == ClaimStatus.SUBMITTED) {
                pending = sum;
                pendingCount = ((Number) row[2]).intValue();
            }
        }
        return new Totals(ExtraTypeService.plain(approved), ExtraTypeService.plain(pending), pendingCount);
    }

    /**
     * @param approved points of approved claims, before the scheme's cap
     * @param pending  points of claims waiting for the curator
     */
    public record Totals(BigDecimal approved, BigDecimal pending, int pendingCount) {
    }

    // ---- helpers ----

    private EvidenceFile file(UUID claimId) {
        RatingExtraEvidence file = evidence.findById(claimId).orElseThrow(ExtraProblems::evidenceNotFound);
        return new EvidenceFile(file.getContentType(), file.getFileName(), file.getContent());
    }

    private Optional<TeacherInfo> teacher(CurrentUser user) {
        return user.id() == null ? Optional.empty() : catalog.teacherByAccount(user.id());
    }

    private boolean curates(Optional<TeacherInfo> teacher, UUID groupId) {
        return teacher.map(found -> curators.curatedGroups(found.id()).stream()
                .anyMatch(group -> group.id().equals(groupId))).orElse(false);
    }

    private Set<UUID> curatedGroups(CurrentUser user) {
        return teacher(user).map(found -> curators.curatedGroups(found.id()).stream().map(CuratedGroup::id)
                .collect(Collectors.toSet())).orElse(Set.of());
    }

    /** DTOs of the claims with a fixed number of statements: types, semesters, groups, files and (queue) students. */
    private List<ClaimDto> dtos(List<RatingExtraClaim> found, boolean withStudents) {
        if (found.isEmpty()) {
            return List.of();
        }
        Map<UUID, RatingExtraType> typeOf = types.findAllById(ids(found, RatingExtraClaim::getTypeId)).stream()
                .collect(Collectors.toMap(RatingExtraType::getId, Function.identity()));
        Map<UUID, String> semesterNames = reads.semesterNames(ids(found, RatingExtraClaim::getSemesterId));
        Map<UUID, GroupRef> groups = catalog.groupRefs(ids(found, RatingExtraClaim::getGroupId));
        Map<UUID, EvidenceMeta> files = evidence.metaOf(ids(found, RatingExtraClaim::getId)).stream()
                .collect(Collectors.toMap(EvidenceMeta::claimId, Function.identity()));
        Map<UUID, StudentRef> students = withStudents
                ? contingent.studentRefs(ids(found, RatingExtraClaim::getStudentId)) : Map.of();
        return found.stream().map(claim -> {
            RatingExtraType type = typeOf.get(claim.getTypeId());
            EvidenceMeta file = files.get(claim.getId());
            StudentRef student = students.get(claim.getStudentId());
            return dto(claim, new TypeView(claim.getTypeId(), type == null ? null : type.getName()),
                    new SemesterView(claim.getSemesterId(), semesterNames.get(claim.getSemesterId())),
                    groups.get(claim.getGroupId()),
                    student == null ? null : new StudentView(student.id(), student.fullName(), student.shortName()),
                    file == null ? null : new EvidenceDto(file.contentType(), file.fileName(), file.sizeBytes()));
        }).toList();
    }

    private static ClaimDto dto(RatingExtraClaim claim, TypeView type, SemesterView semester, GroupRef group,
                                StudentView student, EvidenceDto file) {
        return new ClaimDto(claim.getId(), claim.getStatus(), type, ExtraTypeService.plain(claim.getPoints()),
                claim.getTitle(), claim.getAchievedOn(), semester, group, student, file, claim.getDecisionNote(),
                claim.getDecidedBy(), claim.getDecidedAt(), claim.getCreatedAt(), claim.getVersion());
    }

    private static Collection<UUID> ids(List<RatingExtraClaim> found, Function<RatingExtraClaim, UUID> id) {
        Set<UUID> ids = new HashSet<>();
        found.forEach(claim -> ids.add(id.apply(claim)));
        return ids;
    }
}
