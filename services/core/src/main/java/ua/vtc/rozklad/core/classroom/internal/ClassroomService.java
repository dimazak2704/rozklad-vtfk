package ua.vtc.rozklad.core.classroom.internal;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.classroom.ClassroomCode;
import ua.vtc.rozklad.core.classroom.ClassroomCodesSender;
import ua.vtc.rozklad.core.classroom.ClassroomLink;
import ua.vtc.rozklad.core.classroom.ClassroomLink.Course;
import ua.vtc.rozklad.core.classroom.ClassroomLinkRepository;
import ua.vtc.rozklad.core.classroom.ClassroomProvider;
import ua.vtc.rozklad.core.classroom.ClassroomQueries;
import ua.vtc.rozklad.core.classroom.ClassroomSetting;
import ua.vtc.rozklad.core.classroom.CourseState;
import ua.vtc.rozklad.core.classroom.CuratorState;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDirectory.DisciplineCard;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDirectory.GroupCard;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDirectory.Names;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDirectory.Semester;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDirectory.TeacherCard;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.AdminGroupDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.AdminItemDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.AdminOverviewDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.ClassroomListDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.CourseDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.CoursesDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.CreateRequest;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.CreateResponse;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.CreateResult;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.CreateStatus;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.DisciplineDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.GroupDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.LinkDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.LinkRequest;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.RowDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.RowRole;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.SemesterDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.SendRequest;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.SendResponse;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.TeacherDto;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGateway;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGateway.Actor;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGateway.CourseDraft;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGatewayException;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGatewayException.Reason;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGateways;
import ua.vtc.rozklad.core.journal.GradebookRef;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.VisibleGradebook;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * Google Classroom for gradebooks (I-01, DEC-44). Who may do what:
 * <ul>
 *   <li>the gradebook's owner (load or own pairs, {@code JournalQueries.gradebooksVisibleTo} role OWNER) creates,
 *       links and unlinks its class;</li>
 *   <li>the group's curator, the group's other teachers while {@code teachersSeeGroupJournals} is on (VIEWER:
 *       {@code JournalQueries.readersOf}), substitutes and the admin read; the export is for the curator and the
 *       admin;</li>
 *   <li>a teacher with no relation gets 403 like in the journal, an unknown group or gradebook 404.</li>
 * </ul>
 * Google is never called inside a database transaction: each created class is saved in its own short transaction,
 * so a second «Створити відсутні» creates nothing (the alias {@code p:rozklad-<gradebookId>} finds a course created
 * by a batch that failed halfway). Google's quota and outages stop a batch with a ProblemDetail that carries the
 * rows done so far; any other refusal fails only its row.
 */
@Service
public class ClassroomService {

    /** The project alias of the course of a gradebook. */
    static final String ALIAS_PREFIX = "p:rozklad-";

    private static final Logger log = LoggerFactory.getLogger(ClassroomService.class);
    private static final Pattern VERSION = Pattern.compile("^(?:W/)?\"?(\\d{1,18})\"?$");

    private final JournalQueries journal;
    private final ClassroomDirectory directory;
    private final ClassroomLinkRepository links;
    private final ClassroomSettingsService settings;
    private final ClassroomGateways gateways;
    private final ClassroomCodesSender sender;
    private final ClassroomQueries queries;
    private final TransactionTemplate transaction;

    ClassroomService(JournalQueries journal, ClassroomDirectory directory, ClassroomLinkRepository links,
                     ClassroomSettingsService settings, ClassroomGateways gateways,
                     ObjectProvider<ClassroomCodesSender> senders, ClassroomQueries queries,
                     TransactionTemplate transaction) {
        this.journal = journal;
        this.directory = directory;
        this.links = links;
        this.settings = settings;
        this.gateways = gateways;
        // до 4-4b відправника немає: кнопка «Надіслати групі» прихована (capability=false)
        this.sender = senders.getIfAvailable(NoopClassroomCodesSender::new);
        this.queries = queries;
        this.transaction = transaction;
    }

    static String alias(UUID gradebookId) {
        return ALIAS_PREFIX + gradebookId;
    }

    /**
     * Without {@code groupId}: the teacher's own gradebooks and those of the groups they curate (an admin without a
     * teacher card sees none). With it: every gradebook of the group the caller may read.
     */
    public ClassroomListDto list(CurrentUser user, UUID groupId, UUID semesterId) {
        Semester semester = directory.semester(semesterId);
        Optional<TeacherCard> teacher = directory.teacherOf(user);
        Map<UUID, Access> rows;
        GroupDto group = null;
        if (groupId == null) {
            rows = new LinkedHashMap<>();
            teacher.ifPresent(t -> journal.gradebooksVisibleTo(t.id(), semester.id()).stream()
                    .filter(v -> v.role() == GradebookRole.OWNER || v.role() == GradebookRole.CURATOR)
                    .forEach(v -> rows.put(v.gradebook().id(), new Access(v.gradebook(),
                            v.role() == GradebookRole.OWNER ? RowRole.OWNER : RowRole.CURATOR))));
        } else {
            GroupView view = groupView(user, teacher, groupId, semester);
            rows = view.rows();
            group = new GroupDto(view.group().id(), view.group().code());
        }
        ClassroomSetting setting = settings.current();
        ClassroomProvider provider = settings.providerOf(setting);
        return new ClassroomListDto(semesterDto(semester), provider, provider == ClassroomProvider.FAKE,
                sender.available(), group, rowDtos(rows.values(), semester, setting));
    }

    /** The group's rows for the curator's export: the group's curator and the admin only. */
    GroupRows exportRows(CurrentUser user, UUID groupId, UUID semesterId) {
        Semester semester = directory.semester(semesterId);
        GroupCard group = directory.group(groupId);
        Optional<TeacherCard> teacher = directory.teacherOf(user);
        boolean curator = teacher.isPresent() && teacher.get().id().equals(group.curatorId());
        if (!curator && !user.isAdmin()) {
            throw ClassroomProblems.curatorOnly();
        }
        List<Access> rows = journal.gradebooksOfGroup(groupId, semester.id()).stream()
                .map(ref -> new Access(ref, curator ? RowRole.CURATOR : RowRole.ADMIN))
                .toList();
        return new GroupRows(semester, group, rowDtos(rows, semester, settings.current()));
    }

    /** Creates the classes of the owner's gradebooks that have none (one row result each). */
    public CreateResponse create(CurrentUser user, CreateRequest request) {
        TeacherCard teacher = requireTeacher(user);
        Semester semester = directory.semester(request.semesterId());
        Map<UUID, VisibleGradebook> visible = visible(teacher, semester);
        List<GradebookRef> refs = new ArrayList<>();
        for (UUID id : new LinkedHashSet<>(request.gradebookIds())) {
            refs.add(requireOwner(visible.get(id)));
        }
        ClassroomSetting setting = settings.current();
        ClassroomGateway gateway = gatewayOf(setting, List.of());
        Map<UUID, ClassroomLink> existing = new HashMap<>();
        links.findByGradebookIdIn(refs.stream().map(GradebookRef::id).toList())
                .forEach(link -> existing.put(link.getGradebookId(), link));
        Names names = directory.names(refs.stream().map(GradebookRef::groupId).collect(Collectors.toSet()),
                refs.stream().map(GradebookRef::disciplineId).collect(Collectors.toSet()), owners(existing.values()));
        Map<UUID, GroupCard> groups = names.groups();
        Map<UUID, DisciplineCard> disciplines = names.disciplines();
        Map<UUID, String> teacherNames = new HashMap<>(names.teachers());
        teacherNames.put(teacher.id(), teacher.shortName());
        Actor actor = new Actor(user.id(), teacher.email());

        List<CreateResult> results = new ArrayList<>();
        for (GradebookRef ref : refs) {
            ClassroomLink already = existing.get(ref.id());
            if (already != null) {
                results.add(new CreateResult(ref.id(), CreateStatus.ALREADY_LINKED, null, null,
                        linkDto(already, teacherNames)));
                continue;
            }
            GroupCard group = groups.get(ref.groupId());
            CourseDraft draft = new CourseDraft(alias(ref.id()),
                    ClassroomNames.name(setting.getNameTemplate(), values(semester, group,
                            disciplines.get(ref.disciplineId())), ClassroomSettingsService.ClassroomDefaults.NAME),
                    ClassroomNames.section(setting.getSectionTemplate(), values(semester, group,
                            disciplines.get(ref.disciplineId()))));
            try {
                CreateStatus status = CreateStatus.CREATED;
                Course course;
                try {
                    course = gateway.create(actor, draft);
                } catch (ClassroomGatewayException e) {
                    if (e.reason() != Reason.ALREADY_EXISTS) {
                        throw e;
                    }
                    // клас із цим псевдонімом уже є (попередня спроба впала посередині): прив'язати його
                    course = gateway.get(actor, draft.alias());
                    status = CreateStatus.LINKED_EXISTING;
                }
                CuratorState curator = coTeacher(gateway, actor, setting, group, teacher, course.id());
                Saved saved = save(new ClassroomLink(gradebook(ref), course, draft.alias(), gateway.provider(),
                        teacher.id(), teacher.email(), curator, user.username()));
                results.add(new CreateResult(ref.id(), saved.inserted() ? status : CreateStatus.ALREADY_LINKED,
                        null, null, linkDto(saved.link(), teacherNames)));
            } catch (ClassroomGatewayException e) {
                if (e.stopsBatch()) {
                    log.warn("Classroom batch of {} stopped after {} of {} gradebooks: {}", user.username(),
                            results.size(), refs.size(), e.reason());
                    throw ClassroomProblems.gateway(e, results);
                }
                results.add(new CreateResult(ref.id(), CreateStatus.FAILED, ClassroomProblems.rowCode(e),
                        ClassroomProblems.rowMessage(e), null));
            }
        }
        CreateResponse response = new CreateResponse(count(results, CreateStatus.CREATED),
                count(results, CreateStatus.LINKED_EXISTING), count(results, CreateStatus.ALREADY_LINKED),
                count(results, CreateStatus.FAILED), results);
        log.info("Classroom batch of {} ({}): created {}, linked {}, already {}, failed {}", user.username(),
                gateway.provider(), response.created(), response.linked(), response.alreadyLinked(),
                response.failed());
        return response;
    }

    /** Links one of the owner's existing Google courses to the gradebook. */
    public RowDto link(CurrentUser user, LinkRequest request) {
        TeacherCard teacher = requireTeacher(user);
        Semester semester = directory.semester(request.semesterId());
        GradebookRef ref = requireOwner(visible(teacher, semester).get(request.gradebookId()));
        if (links.findByGradebookId(ref.id()).isPresent()) {
            throw ClassroomProblems.alreadyLinked();
        }
        ClassroomSetting setting = settings.current();
        ClassroomGateway gateway = gatewayOf(setting, List.of());
        Actor actor = new Actor(user.id(), teacher.email());
        GroupCard group = directory.groups(List.of(ref.groupId())).get(ref.groupId());
        Course course;
        CuratorState curator;
        try {
            course = gateway.get(actor, request.courseId());
            if (course.state() != CourseState.ACTIVE && course.state() != CourseState.PROVISIONED) {
                throw ClassroomProblems.courseNotLinkable();
            }
            // courses.get also answers for a course the actor only studies in or can see in the domain: link only
            // a course the actor teaches (the picker's list), or its code would go to the group and, with the
            // domain provider, the admin's rights would add the curator to someone else's course
            String courseId = course.id();
            if (gateway.teacherCourses(actor).stream().noneMatch(own -> own.id().equals(courseId))) {
                throw ClassroomProblems.courseNotFound();
            }
            curator = coTeacher(gateway, actor, setting, group, teacher, course.id());
        } catch (ClassroomGatewayException e) {
            throw ClassroomProblems.gateway(e, List.of());
        }
        Saved saved = save(new ClassroomLink(gradebook(ref), course, null, gateway.provider(), teacher.id(),
                teacher.email(), curator, user.username()));
        if (!saved.inserted()) {
            throw ClassroomProblems.alreadyLinked();
        }
        log.info("Classroom course linked by {} to a gradebook ({})", user.username(), gateway.provider());
        return rowDtos(List.of(new Access(ref, RowRole.OWNER)), semester, setting).getFirst();
    }

    /**
     * Unlinks the gradebook's class; the course in Google stays as it is.
     *
     * @param ifMatch the link's version ({@code "3"}, {@code W/"3"} or {@code 3})
     */
    public void unlink(CurrentUser user, UUID gradebookId, String ifMatch) {
        if (ifMatch == null || ifMatch.isBlank()) {
            throw ClassroomProblems.ifMatchRequired();
        }
        TeacherCard teacher = requireTeacher(user);
        Optional<ClassroomLink> found = links.findByGradebookId(gradebookId);
        UUID semesterId = found.map(ClassroomLink::getSemesterId).orElse(null);
        Semester semester = directory.semester(semesterId);
        requireOwner(visible(teacher, semester).get(gradebookId));
        ClassroomLink link = found.orElseThrow(ClassroomProblems::linkNotFound);
        long version = parseVersion(ifMatch);
        Boolean deleted = transaction.execute(status -> {
            Optional<ClassroomLink> current = links.findById(link.getId());
            if (current.isEmpty()) {
                return false;
            }
            if (current.get().getVersion() != version) {
                throw ClassroomProblems.linkChanged();
            }
            links.delete(current.get());
            links.flush();
            return true;
        });
        if (!Boolean.TRUE.equals(deleted)) {
            throw ClassroomProblems.linkChanged();
        }
        log.info("Classroom course unlinked by {} from a gradebook (the Google course is kept)", user.username());
    }

    /** The teacher's own Google courses to pick from for «Прив'язати наявний». */
    public CoursesDto courses(CurrentUser user) {
        TeacherCard teacher = requireTeacher(user);
        ClassroomSetting setting = settings.current();
        ClassroomGateway gateway = gatewayOf(setting, List.of());
        List<Course> courses;
        try {
            courses = gateway.teacherCourses(new Actor(user.id(), teacher.email()));
        } catch (ClassroomGatewayException e) {
            throw ClassroomProblems.gateway(e, List.of());
        }
        Map<String, UUID> linked = new HashMap<>();
        if (!courses.isEmpty()) {
            links.findByCourseIdIn(courses.stream().map(Course::id).toList())
                    .forEach(link -> linked.putIfAbsent(link.getCourseId(), link.getGradebookId()));
        }
        return new CoursesDto(gateway.provider(), gateway.provider() == ClassroomProvider.FAKE, courses.stream()
                .map(course -> new CourseDto(course.id(), course.name(), course.enrollmentCode(),
                        course.alternateLink(), course.state(), linked.get(course.id())))
                .toList());
    }

    /**
     * Sends the group's codes to its chat through the bot: the group's curator, a teacher who owns one of its
     * gradebooks, or the admin. {@code capability=false} while no sender exists (lane 4-4b).
     */
    public SendResponse send(CurrentUser user, SendRequest request) {
        Semester semester = directory.semester(request.semesterId());
        GroupCard group = directory.group(request.groupId());
        if (!user.isAdmin()) {
            TeacherCard teacher = directory.teacherOf(user).orElseThrow(ClassroomProblems::notTeaching);
            boolean curator = teacher.id().equals(group.curatorId());
            boolean owner = !curator && journal.gradebooksVisibleTo(teacher.id(), semester.id()).stream()
                    .anyMatch(v -> v.role() == GradebookRole.OWNER && v.gradebook().groupId().equals(group.id()));
            if (!curator && !owner) {
                throw ClassroomProblems.notTeaching();
            }
        }
        if (!sender.available()) {
            return new SendResponse(false, 0, 0);
        }
        List<ClassroomCode> codes = queries.codesOfGroup(group.id(), semester.id()).stream()
                .filter(code -> code.enrollmentCode() != null)
                .toList();
        if (codes.isEmpty()) {
            throw ClassroomProblems.noCodes();
        }
        int chats = sender.send(group.id(), codes);
        log.info("Classroom codes of a group sent by {}: {} codes to {} chats", user.username(), codes.size(), chats);
        return new SendResponse(true, codes.size(), chats);
    }

    /** Every class of the semester (optionally of one group) for the admin. */
    public AdminOverviewDto overview(UUID semesterId, UUID groupId) {
        Semester semester = directory.semester(semesterId);
        List<ClassroomLink> all = groupId == null ? links.findBySemesterId(semester.id())
                : links.findBySemesterIdAndGroupId(semester.id(), groupId);
        Names names = directory.names(all.stream().map(ClassroomLink::getGroupId).collect(Collectors.toSet()),
                all.stream().map(ClassroomLink::getDisciplineId).collect(Collectors.toSet()), owners(all));
        Map<UUID, GroupCard> groups = names.groups();
        Map<UUID, DisciplineCard> disciplines = names.disciplines();
        Map<UUID, String> teacherNames = names.teachers();
        List<AdminItemDto> items = new ArrayList<>();
        Map<UUID, Integer> perGroup = new HashMap<>();
        for (ClassroomLink link : all) {
            items.add(new AdminItemDto(link.getGradebookId(), groupDto(groups.get(link.getGroupId()),
                    link.getGroupId()), disciplineDto(disciplines.get(link.getDisciplineId()),
                    link.getDisciplineId()), linkDto(link, teacherNames)));
            perGroup.merge(link.getGroupId(), 1, Integer::sum);
        }
        items.sort(Comparator.comparing((AdminItemDto item) -> item.group().code(), UkrainianOrder.NATURAL)
                .thenComparing(item -> item.discipline().name(), UkrainianOrder.NATURAL)
                .thenComparing(AdminItemDto::gradebookId));
        List<AdminGroupDto> groupRows = new ArrayList<>();
        perGroup.forEach((id, count) -> groupRows.add(new AdminGroupDto(id, groupDto(groups.get(id), id).code(),
                count)));
        groupRows.sort(Comparator.comparing(AdminGroupDto::code, UkrainianOrder.NATURAL)
                .thenComparing(AdminGroupDto::id));
        ClassroomProvider provider = settings.providerOf(settings.current());
        return new AdminOverviewDto(semesterDto(semester), provider, provider == ClassroomProvider.FAKE, groupRows,
                items);
    }

    // ---- access

    /**
     * The group's gradebooks the caller may read, with the role: owner rows, then the curator (all rows), the admin
     * (all rows), a substitute (own pairs, read), and VIEWER when the journal lists the caller among the readers of
     * a gradebook of the group they do not own (the setting {@code teachersSeeGroupJournals} makes it group-wide).
     */
    private GroupView groupView(CurrentUser user, Optional<TeacherCard> teacher, UUID groupId, Semester semester) {
        GroupCard group = directory.group(groupId);
        List<GradebookRef> books = journal.gradebooksOfGroup(groupId, semester.id());
        Map<UUID, GradebookRole> mine = new HashMap<>();
        teacher.ifPresent(t -> journal.gradebooksVisibleTo(t.id(), semester.id()).stream()
                .filter(v -> v.gradebook().groupId().equals(groupId))
                .forEach(v -> mine.put(v.gradebook().id(), v.role())));
        boolean curator = teacher.isPresent() && teacher.get().id().equals(group.curatorId());
        Map<UUID, Access> rows = new LinkedHashMap<>();
        List<GradebookRef> undecided = new ArrayList<>();
        for (GradebookRef book : books) {
            GradebookRole role = mine.get(book.id());
            if (role == GradebookRole.OWNER) {
                rows.put(book.id(), new Access(book, RowRole.OWNER));
            } else if (curator) {
                rows.put(book.id(), new Access(book, RowRole.CURATOR));
            } else if (user.isAdmin()) {
                rows.put(book.id(), new Access(book, RowRole.ADMIN));
            } else if (role != null) {
                rows.put(book.id(), new Access(book, RowRole.VIEWER));
            } else {
                undecided.add(book);
            }
        }
        if (!undecided.isEmpty() && user.id() != null
                && journal.readersOf(undecided.getFirst().id()).contains(user.id())) {
            undecided.forEach(book -> rows.put(book.id(), new Access(book, RowRole.VIEWER)));
        }
        if (rows.isEmpty() && !curator && !user.isAdmin()) {
            throw ClassroomProblems.notTeaching();
        }
        return new GroupView(group, rows);
    }

    private TeacherCard requireTeacher(CurrentUser user) {
        return directory.teacherOf(user).orElseThrow(() -> user.isAdmin() ? ClassroomProblems.readOnly()
                : ClassroomProblems.notTeaching());
    }

    private Map<UUID, VisibleGradebook> visible(TeacherCard teacher, Semester semester) {
        Map<UUID, VisibleGradebook> visible = new HashMap<>();
        journal.gradebooksVisibleTo(teacher.id(), semester.id()).forEach(v -> visible.put(v.gradebook().id(), v));
        return visible;
    }

    private static GradebookRef requireOwner(VisibleGradebook visible) {
        if (visible == null) {
            throw ClassroomProblems.notTeaching();
        }
        if (visible.role() != GradebookRole.OWNER) {
            throw ClassroomProblems.readOnly();
        }
        return visible.gradebook();
    }

    private ClassroomGateway gatewayOf(ClassroomSetting setting, List<?> done) {
        try {
            return gateways.gateway(settings.providerOf(setting));
        } catch (ClassroomGatewayException e) {
            throw ClassroomProblems.gateway(e, done);
        }
    }

    // ---- Google

    /** Adds the group's curator as a co-teacher when the setting is on and there is someone else to add. */
    private static CuratorState coTeacher(ClassroomGateway gateway, Actor actor, ClassroomSetting setting,
                                          GroupCard group, TeacherCard owner, String courseId) {
        if (!setting.isAddCurator() || group == null || group.curatorId() == null || group.curatorEmail() == null
                || group.curatorId().equals(owner.id())) {
            return CuratorState.SKIPPED;
        }
        try {
            return gateway.addCoTeacher(actor, courseId, group.curatorEmail());
        } catch (ClassroomGatewayException e) {
            // клас уже створено: куратора можна додати вручну в Classroom
            log.warn("The curator could not be added to a Classroom course: {}", e.reason());
            return CuratorState.FAILED;
        }
    }

    /** Saves a new link in its own transaction; a gradebook linked meanwhile keeps the other link. */
    private Saved save(ClassroomLink link) {
        try {
            return transaction.execute(status -> {
                Optional<ClassroomLink> other = links.findByGradebookId(link.getGradebookId());
                if (other.isPresent()) {
                    return new Saved(other.get(), false);
                }
                return new Saved(links.saveAndFlush(link), true);
            });
        } catch (DataIntegrityViolationException e) {
            // інший запит прив'язав журнал між читанням і записом (унікальний gradebook_id)
            return new Saved(links.findByGradebookId(link.getGradebookId()).orElseThrow(() -> e), false);
        }
    }

    // ---- DTOs

    private List<RowDto> rowDtos(Collection<Access> rows, Semester semester, ClassroomSetting setting) {
        if (rows.isEmpty()) {
            return List.of();
        }
        List<UUID> ids = rows.stream().map(access -> access.ref().id()).toList();
        Map<UUID, ClassroomLink> byGradebook = new HashMap<>();
        links.findByGradebookIdIn(ids).forEach(link -> byGradebook.put(link.getGradebookId(), link));
        Set<UUID> groupIds = new HashSet<>();
        Set<UUID> disciplineIds = new HashSet<>();
        rows.forEach(access -> {
            groupIds.add(access.ref().groupId());
            disciplineIds.add(access.ref().disciplineId());
        });
        Names names = directory.names(groupIds, disciplineIds, owners(byGradebook.values()));
        Map<UUID, GroupCard> groups = names.groups();
        Map<UUID, DisciplineCard> disciplines = names.disciplines();
        Map<UUID, String> teacherNames = names.teachers();
        List<RowDto> dtos = new ArrayList<>();
        for (Access access : rows) {
            GradebookRef ref = access.ref();
            GroupCard group = groups.get(ref.groupId());
            DisciplineCard discipline = disciplines.get(ref.disciplineId());
            ClassroomLink link = byGradebook.get(ref.id());
            dtos.add(new RowDto(ref.id(), groupDto(group, ref.groupId()), disciplineDto(discipline,
                    ref.disciplineId()), access.role(), access.role() == RowRole.OWNER,
                    ClassroomNames.name(setting.getNameTemplate(), values(semester, group, discipline),
                            ClassroomSettingsService.ClassroomDefaults.NAME),
                    link == null ? null : linkDto(link, teacherNames)));
        }
        dtos.sort(Comparator.comparing((RowDto row) -> row.group().code(), UkrainianOrder.NATURAL)
                .thenComparing(row -> row.discipline().name(), UkrainianOrder.NATURAL)
                .thenComparing(RowDto::gradebookId));
        return dtos;
    }

    static LinkDto linkDto(ClassroomLink link, Map<UUID, String> teacherNames) {
        UUID owner = link.getOwnerTeacherId();
        TeacherDto teacher = owner == null ? null : new TeacherDto(owner, teacherNames.get(owner));
        return new LinkDto(link.getCourseId(), link.getCourseName(), link.getEnrollmentCode(),
                link.getAlternateLink(), link.getCourseState(), link.getProvider(),
                link.getProvider() == ClassroomProvider.FAKE, link.getAlias() != null, link.getCuratorState(),
                teacher, link.getCreatedBy(), link.getCreatedAt(), link.getVersion());
    }

    private static Set<UUID> owners(Collection<ClassroomLink> links) {
        Set<UUID> owners = new HashSet<>();
        links.forEach(link -> {
            if (link.getOwnerTeacherId() != null) {
                owners.add(link.getOwnerTeacherId());
            }
        });
        return owners;
    }

    static ClassroomNames.Values values(Semester semester, GroupCard group, DisciplineCard discipline) {
        return new ClassroomNames.Values(discipline == null ? null : discipline.name(),
                discipline == null ? null : discipline.shortName(), group == null ? null : group.code(),
                semester.years(), semester.name());
    }

    private static ClassroomLink.Gradebook gradebook(GradebookRef ref) {
        return new ClassroomLink.Gradebook(ref.id(), ref.semesterId(), ref.groupId(), ref.disciplineId());
    }

    private static GroupDto groupDto(GroupCard group, UUID id) {
        return new GroupDto(id, group == null ? "" : group.code());
    }

    private static DisciplineDto disciplineDto(DisciplineCard discipline, UUID id) {
        return discipline == null ? new DisciplineDto(id, "", "")
                : new DisciplineDto(id, discipline.name(), discipline.shortName());
    }

    static SemesterDto semesterDto(Semester semester) {
        return new SemesterDto(semester.id(), semester.name(), semester.years());
    }

    private static int count(List<CreateResult> results, CreateStatus status) {
        return (int) results.stream().filter(result -> result.status() == status).count();
    }

    static long parseVersion(String ifMatch) {
        Matcher matcher = VERSION.matcher(ifMatch.strip());
        if (!matcher.matches()) {
            throw ClassroomProblems.linkChanged();
        }
        return Long.parseLong(matcher.group(1));
    }

    /** A gradebook the caller may see and in which role. */
    record Access(GradebookRef ref, RowRole role) {
    }

    private record GroupView(GroupCard group, Map<UUID, Access> rows) {
    }

    /** The rows of one group for the export. */
    record GroupRows(Semester semester, GroupCard group, List<RowDto> rows) {
    }

    private record Saved(ClassroomLink link, boolean inserted) {
    }
}
