package ua.vtc.rozklad.notification.support;

import java.time.LocalDate;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.CuratorDigests;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.GroupDigest;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.PendingPair;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.PendingPairs;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.DigestEntry;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.DigestGradebook;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.DigestItem;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.Discipline;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.Group;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.Mark;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.StudentBotSummary;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.StudentDigest;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.SubstitutionStudent;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.SubstitutionStudents;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.ConfirmationDecision;
import ua.vtc.rozklad.notification.core.CoreClient;
import ua.vtc.rozklad.notification.core.CoreClient.LinkedStudent;
import ua.vtc.rozklad.notification.core.CoreDtos.BellSchedule;
import ua.vtc.rozklad.notification.core.CoreDtos.ChangeSummary;
import ua.vtc.rozklad.notification.core.CoreDtos.CurrentUser;
import ua.vtc.rozklad.notification.core.CoreDtos.MailRecipient;
import ua.vtc.rozklad.notification.core.CoreDtos.PublicGroup;
import ua.vtc.rozklad.notification.core.CoreDtos.PublicMeta;
import ua.vtc.rozklad.notification.core.CoreDtos.PublicTeacher;
import ua.vtc.rozklad.notification.core.CoreDtos.Schedule;
import ua.vtc.rozklad.notification.core.CoreDtos.ScheduleDay;
import ua.vtc.rozklad.notification.core.CoreDtos.ScheduleOwner;
import ua.vtc.rozklad.notification.core.CoreDtos.SearchHit;
import ua.vtc.rozklad.notification.core.OwnerType;
import ua.vtc.rozklad.notification.core.UpstreamRejectedException;
import ua.vtc.rozklad.notification.core.UpstreamUnavailableException;

/**
 * core stand-in with the fixtures of {@link CoreFixtures}; records commands and can be switched off. Like core, it
 * refuses a visitor's schedule that starts before the Monday of the public history window ({@code historyDays} back
 * from {@code today}) and serves any date to the bot's service token ({@link #archiveSchedule}).
 */
public class FakeCoreClient implements CoreClient {

    public record Reply(UUID changeId, UUID teacherId, ConfirmationDecision decision) {
    }

    private final List<Reply> replies = new CopyOnWriteArrayList<>();
    private final List<AbsenceReport> absences = new CopyOnWriteArrayList<>();
    private final AtomicInteger scheduleCalls = new AtomicInteger();
    private final AtomicInteger archiveCalls = new AtomicInteger();
    private final AtomicInteger teacherCalls = new AtomicInteger();
    private final AtomicInteger teacherCallsInTransaction = new AtomicInteger();
    private final AtomicInteger metaCalls = new AtomicInteger();
    private final AtomicInteger metaCallsInTransaction = new AtomicInteger();
    private final java.util.Set<LocalDate> holidays = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private final List<PublicGroup> addedGroups = new CopyOnWriteArrayList<>();
    private final List<PublicTeacher> addedTeachers = new CopyOnWriteArrayList<>();
    private final java.util.Map<UUID, TeacherStatus> teacherStatuses = new java.util.concurrent.ConcurrentHashMap<>();
    private final List<MailRecipient> mailRecipients = new CopyOnWriteArrayList<>();
    private final AtomicInteger mailRecipientCalls = new AtomicInteger();
    private final AtomicInteger mailRecipientCallsInTransaction = new AtomicInteger();
    private final java.util.Map<UUID, LinkedStudent> students = new java.util.concurrent.ConcurrentHashMap<>();
    private final AtomicInteger studentCalls = new AtomicInteger();
    /** Journal cells per student as core holds them now (the digest endpoint filters them by {@code since}). */
    private final java.util.Map<UUID, StudentDigest> digests = new java.util.concurrent.ConcurrentHashMap<>();
    private final java.util.Map<UUID, SubstitutionStudents> substitutionStudents =
            new java.util.concurrent.ConcurrentHashMap<>();
    private final java.util.Map<UUID, StudentBotSummary> botSummaries = new java.util.concurrent.ConcurrentHashMap<>();
    private final AtomicInteger digestCalls = new AtomicInteger();
    private final AtomicInteger notifyCallsInTransaction = new AtomicInteger();
    private volatile boolean studentNotifyUnavailable;
    private volatile boolean unavailable;
    private volatile boolean mailRecipientsUnavailable;
    private volatile RuntimeException replyFailure;
    private volatile RuntimeException absenceFailure;
    private volatile ChangeStatus noticeStatus;
    private volatile LocalDate today = LocalDate.of(2026, 10, 19);
    private volatile Integer historyDays = 7;

    public void reset() {
        replies.clear();
        absences.clear();
        scheduleCalls.set(0);
        archiveCalls.set(0);
        historyDays = 7;
        teacherCalls.set(0);
        teacherCallsInTransaction.set(0);
        metaCalls.set(0);
        metaCallsInTransaction.set(0);
        holidays.clear();
        addedGroups.clear();
        addedTeachers.clear();
        teacherStatuses.clear();
        mailRecipients.clear();
        students.clear();
        studentCalls.set(0);
        digests.clear();
        substitutionStudents.clear();
        botSummaries.clear();
        digestCalls.set(0);
        notifyCallsInTransaction.set(0);
        studentNotifyUnavailable = false;
        mailRecipientCalls.set(0);
        mailRecipientCallsInTransaction.set(0);
        mailRecipientsUnavailable = false;
        unavailable = false;
        replyFailure = null;
        absenceFailure = null;
        noticeStatus = null;
        today = LocalDate.of(2026, 10, 19);
        pendingPairs.clear();
        curatorDigests.clear();
        ackedAlerts.clear();
        staffNotifyUnavailable = false;
        pendingCalls.set(0);
        digestsCalls.set(0);
    }

    // ------------------------------------------------------------------ lane 3-3a: teachers and curators

    private final List<PendingPair> pendingPairs = new CopyOnWriteArrayList<>();
    private final java.util.Map<LocalDate, List<GroupDigest>> curatorDigests =
            new java.util.concurrent.ConcurrentHashMap<>();
    private final java.util.Set<UUID> ackedAlerts = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private final AtomicInteger pendingCalls = new AtomicInteger();
    private final AtomicInteger digestsCalls = new AtomicInteger();
    private volatile boolean staffNotifyUnavailable;

    /** A pair that waits for the roll call (core lists it while its end is within the asked range). */
    public void addPendingPair(PendingPair pair) {
        pendingPairs.add(pair);
    }

    /** The roll call of the column was taken: core stops listing it. */
    public void markTaken(UUID columnId) {
        pendingPairs.removeIf(pair -> pair.columnId().equals(columnId));
    }

    public void setCuratorDigests(LocalDate date, List<GroupDigest> groups) {
        curatorDigests.put(date, List.copyOf(groups));
    }

    public java.util.Set<UUID> ackedAlerts() {
        return java.util.Set.copyOf(ackedAlerts);
    }

    public void setStaffNotifyUnavailable(boolean value) {
        staffNotifyUnavailable = value;
    }

    public int pendingCalls() {
        return pendingCalls.get();
    }

    public int digestsCalls() {
        return digestsCalls.get();
    }

    @Override
    public PendingPairs journalPending(java.time.Instant since) {
        pendingCalls.incrementAndGet();
        if (staffNotifyUnavailable) {
            throw new UpstreamUnavailableException("core", "journal pending", null);
        }
        return new PendingPairs(since, null, pendingPairs.stream()
                .filter(pair -> !pair.endsAt().isBefore(since)).toList());
    }

    @Override
    public CuratorDigests curatorDigests(LocalDate date, boolean alertsOnly) {
        digestsCalls.incrementAndGet();
        if (staffNotifyUnavailable) {
            throw new UpstreamUnavailableException("core", "curator digests", null);
        }
        List<GroupDigest> groups = curatorDigests.getOrDefault(date, List.of()).stream()
                .map(group -> new GroupDigest(group.group(), group.curator(),
                        alertsOnly ? null : group.absences(), alertsOnly ? null : group.grades(),
                        group.alerts().stream().filter(alert -> !ackedAlerts.contains(alert.id())).toList()))
                .filter(group -> !alertsOnly || !group.alerts().isEmpty())
                .filter(group -> !group.emptyDay())
                .toList();
        return new CuratorDigests(date, null, alertsOnly, groups);
    }

    @Override
    public int ackCuratorAlerts(List<UUID> alertIds) {
        if (staffNotifyUnavailable) {
            throw new UpstreamUnavailableException("core", "curator alerts ack", null);
        }
        return (int) alertIds.stream().filter(ackedAlerts::add).count();
    }

    /**
     * Answers as core does for a NOTIFY change in {@code status}: «Добре» keeps the status, «Не можу» declines a
     * CONFIRMED change and keeps an APPLIED one (an objection). {@code null} switches back to CONFIRM answers.
     */
    public void answerAsNotice(ChangeStatus status) {
        this.noticeStatus = status;
    }

    /** A group the dispatcher created after the fixtures (core's catalog changed). */
    public void addGroup(PublicGroup group) {
        addedGroups.add(group);
    }

    /** A teacher the dispatcher created after the fixtures (core's catalog changed). */
    public void addTeacher(PublicTeacher teacher) {
        addedTeachers.add(teacher);
    }

    /** The dispatcher made the teacher inactive ({@code INACTIVE}) or removed him ({@code GONE}). */
    public void setTeacherStatus(UUID teacherId, TeacherStatus status) {
        teacherStatuses.put(teacherId, status);
    }

    /** An account core reports in {@code GET /api/internal/mail-recipients}. */
    public void addMailRecipient(MailRecipient recipient) {
        mailRecipients.add(recipient);
    }

    /** A student core links to {@code student.accountId()} ({@code GET /api/internal/notify/students/by-account}). */
    public void linkStudent(LinkedStudent student) {
        students.put(student.accountId(), student);
    }

    /** The account is no longer linked to any student (core answers 404). */
    public void unlinkStudent(UUID accountId) {
        students.remove(accountId);
    }

    public int studentCalls() {
        return studentCalls.get();
    }

    @Override
    public Optional<LinkedStudent> studentByAccount(UUID accountId) {
        studentCalls.incrementAndGet();
        available();
        return Optional.ofNullable(students.get(accountId));
    }

    /** Core's current cells of a student (replaces what was there): corrected values change, deleted ones go. */
    public void setDigest(UUID studentId, UUID accountId, String groupCode, List<DigestItem> items) {
        digests.put(studentId, digest(studentId, accountId, groupCode, items));
    }

    /** Core's wire shape of these lines: one gradebook per discipline, a number as a grade, other values as marks. */
    private static StudentDigest digest(UUID studentId, UUID accountId, String groupCode, List<DigestItem> items) {
        java.util.Map<UUID, List<DigestItem>> byBook = new java.util.LinkedHashMap<>();
        items.forEach(item -> byBook.computeIfAbsent(item.gradebookId(), key -> new java.util.ArrayList<>()).add(item));
        List<DigestGradebook> books = byBook.entrySet().stream().map(book -> new DigestGradebook(book.getKey(), null,
                new Group(null, groupCode), new Discipline(null, null, book.getValue().getFirst().disciplineName()),
                "FIVE", book.getValue().stream().map(FakeCoreClient::entry).toList())).toList();
        return new StudentDigest(studentId, accountId, null, null, items.size(), books);
    }

    private static DigestEntry entry(DigestItem item) {
        Integer grade = !item.absence() && item.value() != null && item.value().matches("\\d+")
                ? Integer.valueOf(item.value()) : null;
        Mark mark = grade != null ? null : new Mark(item.value(), null, item.absence(), item.excused());
        return new DigestEntry(item.columnId(), "LESSON", item.lessonDate(), null, null, item.columnTitle(), grade, mark,
                null, null, item.changedAt());
    }

    /** Core no longer knows the student (404). */
    public void forgetDigest(UUID studentId) {
        digests.remove(studentId);
    }

    public void setSubstitutionStudents(UUID changeId, LocalDate date, List<SubstitutionStudent> reached) {
        substitutionStudents.put(changeId,
                new SubstitutionStudents(changeId, date, null, null, null, 0, "APPLIED", reached));
    }

    public void setBotSummary(StudentBotSummary summary) {
        botSummaries.put(summary.studentId(), summary);
    }

    /** Only the student notify endpoints fail (digest, substitution students, bot summary). */
    public void setStudentNotifyUnavailable(boolean value) {
        studentNotifyUnavailable = value;
    }

    public int digestCalls() {
        return digestCalls.get();
    }

    /** Student notify reads made while a transaction was open (must stay 0: no HTTP under a row lock). */
    public int notifyCallsInTransaction() {
        return notifyCallsInTransaction.get();
    }

    private void studentNotify() {
        if (org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive()) {
            notifyCallsInTransaction.incrementAndGet();
        }
        available();
        if (studentNotifyUnavailable) {
            throw new UpstreamUnavailableException("core", "test: student notify unavailable", null);
        }
    }

    @Override
    public Optional<StudentDigest> studentDigest(UUID studentId, java.time.Instant since) {
        digestCalls.incrementAndGet();
        studentNotify();
        StudentDigest digest = digests.get(studentId);
        if (digest == null) {
            return Optional.empty();
        }
        return Optional.of(digest(studentId, digest.accountId(), digest.groupCode(),
                // як справжній core: лише клітинки, записані строго після since
                digest.items().stream().filter(item -> item.changedAt().isAfter(since)).toList()));
    }

    @Override
    public Optional<SubstitutionStudents> substitutionStudents(UUID changeId) {
        studentNotify();
        return Optional.ofNullable(substitutionStudents.get(changeId));
    }

    @Override
    public Optional<StudentBotSummary> studentBotSummary(UUID studentId) {
        studentNotify();
        return Optional.ofNullable(botSummaries.get(studentId));
    }

    /** Only the mail-recipients endpoint fails (the rest of core answers). */
    public void setMailRecipientsUnavailable(boolean value) {
        this.mailRecipientsUnavailable = value;
    }

    public int mailRecipientCalls() {
        return mailRecipientCalls.get();
    }

    /** Calls of {@link #mailRecipients} made while the calling thread had a database transaction open. */
    public int mailRecipientCallsInTransaction() {
        return mailRecipientCallsInTransaction.get();
    }

    @Override
    public List<MailRecipient> mailRecipients(MailRecipientQuery query) {
        mailRecipientCalls.incrementAndGet();
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            mailRecipientCallsInTransaction.incrementAndGet();
        }
        available();
        if (mailRecipientsUnavailable) {
            throw new UpstreamUnavailableException("core", "test: mail recipients unavailable", null);
        }
        return mailRecipients.stream().filter(recipient -> switch (query.parameter()) {
            case "teacherId" -> query.value().equals(String.valueOf(recipient.teacherId()));
            case "accountId" -> query.value().equals(String.valueOf(recipient.accountId()));
            case "role" -> recipient.roles().contains(query.value());
            default -> false;
        }).toList();
    }

    public void setUnavailable(boolean value) {
        this.unavailable = value;
    }

    public void failReplies(RuntimeException failure) {
        this.replyFailure = failure;
    }

    public void failAbsences(RuntimeException failure) {
        this.absenceFailure = failure;
    }

    public void setToday(LocalDate value) {
        this.today = value;
    }

    /** The setting {@code public.changesHistoryDays}; {@code null} plays an older core without the window. */
    public void setHistoryDays(Integer days) {
        this.historyDays = days;
    }

    /** Schedules the bot asked for with its service token (the whole archive). */
    public int archiveCalls() {
        return archiveCalls.get();
    }

    public List<Reply> replies() {
        return List.copyOf(replies);
    }

    public List<AbsenceReport> absences() {
        return List.copyOf(absences);
    }

    public int scheduleCalls() {
        return scheduleCalls.get();
    }

    /** Calls of {@link #teachers()}, the HTTP request behind every teacher name. */
    public int teacherCalls() {
        return teacherCalls.get();
    }

    /** Calls of {@link #teachers()} made while the calling thread had a database transaction open. */
    public int teacherCallsInTransaction() {
        return teacherCallsInTransaction.get();
    }

    /** Calls of {@link #meta()}, the HTTP request behind the public history window. */
    public int metaCalls() {
        return metaCalls.get();
    }

    /** Calls of {@link #meta()} made while the calling thread had a database transaction open. */
    public int metaCallsInTransaction() {
        return metaCallsInTransaction.get();
    }

    @Override
    public PublicMeta meta() {
        metaCalls.incrementAndGet();
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            metaCallsInTransaction.incrementAndGet();
        }
        available();
        return CoreFixtures.meta(today, publicHistoryFrom());
    }

    @Override
    public List<PublicGroup> groups() {
        available();
        return java.util.stream.Stream.concat(CoreFixtures.groups().stream(), addedGroups.stream()).toList();
    }

    @Override
    public List<PublicTeacher> teachers() {
        teacherCalls.incrementAndGet();
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            teacherCallsInTransaction.incrementAndGet();
        }
        available();
        // як core: у публічному списку лише активні викладачі
        return java.util.stream.Stream.concat(CoreFixtures.teachers().stream(), addedTeachers.stream())
                .filter(teacher -> teacherStatuses.getOrDefault(teacher.id(), TeacherStatus.ACTIVE)
                        == TeacherStatus.ACTIVE)
                .toList();
    }

    @Override
    public TeacherStatus teacherStatus(UUID teacherId) {
        available();
        return teacherStatuses.getOrDefault(teacherId, TeacherStatus.ACTIVE);
    }

    @Override
    public List<SearchHit> search(String query, int limit) {
        available();
        String normalized = query.strip().toLowerCase(Locale.forLanguageTag("uk"));
        List<SearchHit> hits = switch (normalized) {
            case "4кі1", "4ki1" -> List.of(group("4КІ1", CoreFixtures.GROUP_4KI1));
            case "4кі" -> List.of(group("4КІ1", CoreFixtures.GROUP_4KI1), group("4КІ2", CoreFixtures.GROUP_4KI2));
            case "кренц", "кренцін" -> List.of(new SearchHit("TEACHER", CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.",
                    "Циклова комісія КІ", "/t/" + CoreFixtures.TEACHER_KRENTSIN));
            case "6" -> List.of(new SearchHit("ROOM", CoreFixtures.ROOM_6, "ауд. 6", "Комп’ютерний клас", "/r/6"));
            default -> List.of();
        };
        return hits.stream().limit(limit).toList();
    }

    @Override
    public BellSchedule bells(LocalDate date) {
        available();
        return CoreFixtures.bells(date.getDayOfWeek().getValue());
    }

    /** Holidays (no lessons, not a study day) for every owner. */
    public void addHoliday(LocalDate date) {
        holidays.add(date);
    }

    /** Every date of the range; Monday–Friday outside {@link #addHoliday holidays} are study days. */
    @Override
    public Schedule schedule(OwnerType type, UUID ownerId, LocalDate from, LocalDate to) {
        available();
        LocalDate publicFrom = publicHistoryFrom();
        if (publicFrom != null && from.isBefore(publicFrom.with(java.time.DayOfWeek.MONDAY))) {
            throw new UpstreamRejectedException(404, "Розклад із замінами за тижні до … бачить лише персонал коледжу.",
                    UpstreamRejectedException.HISTORY_NOT_PUBLIC);
        }
        return scheduleOf(type, ownerId, from, to);
    }

    @Override
    public Schedule archiveSchedule(OwnerType type, UUID ownerId, LocalDate from, LocalDate to) {
        available();
        archiveCalls.incrementAndGet();
        return scheduleOf(type, ownerId, from, to);
    }

    private LocalDate publicHistoryFrom() {
        Integer days = historyDays;
        return days == null ? null : today.minusDays(days);
    }

    private Schedule scheduleOf(OwnerType type, UUID ownerId, LocalDate from, LocalDate to) {
        scheduleCalls.incrementAndGet();
        List<ScheduleDay> days = new java.util.ArrayList<>();
        for (LocalDate date = from; !date.isAfter(to); date = date.plusDays(1)) {
            days.add(day(type, ownerId, date));
        }
        String label = switch (type) {
            case GROUP -> CoreFixtures.groups().stream().filter(group -> group.id().equals(ownerId))
                    .map(PublicGroup::code).findFirst().orElse("?");
            case TEACHER -> CoreFixtures.teachers().stream().filter(teacher -> teacher.id().equals(ownerId))
                    .map(PublicTeacher::label).findFirst().orElse("?");
            case ROOM -> "ауд. 6";
        };
        return new Schedule(new ScheduleOwner(type.name(), ownerId, label), from, to, days);
    }

    private ScheduleDay day(OwnerType type, UUID ownerId, LocalDate date) {
        boolean studyDay = date.getDayOfWeek().getValue() <= 5 && !holidays.contains(date);
        if (studyDay && type == OwnerType.GROUP && ownerId.equals(CoreFixtures.GROUP_4KI1)) {
            return CoreFixtures.day4ki1(date);
        }
        if (studyDay && type == OwnerType.TEACHER && ownerId.equals(CoreFixtures.TEACHER_NEPYIVODA)) {
            return CoreFixtures.teacherDay(date);
        }
        return new ScheduleDay(date, date.getDayOfWeek().getValue(), null, null, studyDay, null, List.of());
    }

    @Override
    public CurrentUser currentUser(String bearerToken) {
        available();
        return switch (bearerToken) {
            case "teacher-token" -> new CurrentUser(UUID.randomUUID(), "nepyivoda", List.of("TEACHER"),
                    CoreFixtures.teachers().get(1));
            default -> new CurrentUser(UUID.randomUUID(), "someone", List.of("TEACHER"), null);
        };
    }

    @Override
    public ChangeSummary replyToChange(UUID changeId, UUID teacherId, ConfirmationDecision decision, String comment) {
        available();
        if (replyFailure != null) {
            throw replyFailure;
        }
        replies.add(new Reply(changeId, teacherId, decision));
        ChangeStatus notice = noticeStatus;
        if (notice != null) {
            ChangeStatus after = decision == ConfirmationDecision.DECLINE && notice == ChangeStatus.CONFIRMED
                    ? ChangeStatus.DECLINED : notice;
            return new ChangeSummary(changeId, after, "NOTIFY", decision);
        }
        return new ChangeSummary(changeId, decision == ConfirmationDecision.CONFIRM
                ? ChangeStatus.CONFIRMED
                : ChangeStatus.DECLINED, "CONFIRM", decision);
    }

    @Override
    public void reportAbsence(AbsenceReport report) {
        available();
        if (absenceFailure != null) {
            throw absenceFailure;
        }
        absences.add(report);
    }

    private void available() {
        if (unavailable) {
            throw new UpstreamUnavailableException("core", "test: core is down", null);
        }
    }

    private static SearchHit group(String code, UUID id) {
        return new SearchHit("GROUP", id, code, "Комп’ютерна інженерія", "/g/" + code);
    }
}
