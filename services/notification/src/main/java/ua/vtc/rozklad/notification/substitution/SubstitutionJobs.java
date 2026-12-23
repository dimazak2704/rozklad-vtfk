package ua.vtc.rozklad.notification.substitution;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.config.BotProperties;
import ua.vtc.rozklad.notification.core.UpstreamRejectedException;
import ua.vtc.rozklad.notification.core.UpstreamUnavailableException;
import ua.vtc.rozklad.notification.delivery.DeliveryPurpose;
import ua.vtc.rozklad.notification.delivery.OutboundDraft;
import ua.vtc.rozklad.notification.delivery.Recipient;
import ua.vtc.rozklad.notification.email.EmailKind;
import ua.vtc.rozklad.notification.email.MailReach;
import ua.vtc.rozklad.notification.substitution.SubstitutionMails.Unreached;
import ua.vtc.rozklad.notification.text.WebLinks;

/**
 * The periodic jobs on substitutions: the reminder after a passed deadline (CONFIRM only) with a notice to
 * admins, the calm warnings about teachers without Telegram (both write the e-mail intents too,
 * {@link SubstitutionMails}, and with the bot off only those), without the bot the warnings about teachers whom no
 * letter reaches ({@link #reportTeachersUnreachableByMail()}), and the purge of old local copies.
 */
@Service
public class SubstitutionJobs {

    private static final Logger log = LoggerFactory.getLogger(SubstitutionJobs.class);
    private static final Comparator<SubstitutionRequest> BY_TEACHER_DATE_PAIR =
            Comparator.comparing(SubstitutionRequest::getTeacherId)
                    .thenComparing(SubstitutionRequest::getLessonDate)
                    .thenComparingInt(SubstitutionRequest::getPair);
    /** The order in which the dispatcher phones: the earliest lesson first. */
    private static final Comparator<SubstitutionRequest> BY_DATE_PAIR =
            Comparator.comparing(SubstitutionRequest::getLessonDate)
                    .thenComparingInt(SubstitutionRequest::getPair)
                    .thenComparing(SubstitutionRequest::getChangeId);
    /** How long the letter about a later date waits for the dispatcher to decide the rest of it. */
    static final Duration GATHER = Duration.ofMinutes(10);

    private final SubstitutionRequestRepository requests;
    private final SubstitutionChats chats;
    private final SubstitutionMails mails;
    private final TeacherNames names;
    private final WebLinks links;
    private final TransactionTemplate transactions;
    private final BotProperties properties;
    private final MailReach reach;
    private final Clock clock;

    /** Public for tests of the scheduler, which stub the jobs. */
    public SubstitutionJobs(SubstitutionRequestRepository requests, SubstitutionChats chats,
                                 SubstitutionMails mails, TeacherNames names, WebLinks links,
                                 TransactionTemplate transactions, BotProperties properties, MailReach reach,
                                 Clock clock) {
        this.requests = requests;
        this.chats = chats;
        this.mails = mails;
        this.names = names;
        this.links = links;
        this.transactions = transactions;
        this.properties = properties;
        this.reach = reach;
        this.clock = clock;
    }

    /** The reminder of one deadline round: core's re-sent request and {@link #remindOverdue()} share it. */
    static String reminderKey(SubstitutionRequest request) {
        return "reminder:" + request.getChangeId() + ":" + request.getDeadline().toEpochMilli();
    }

    /**
     * Deadline passed without an answer: one reminder to the teacher and a notice to admins. Requests
     * that never reached the teacher (no Telegram) were already reported by
     * {@link #reportTeachersWithoutTelegram()}; lessons already over (an earlier day, or today after the pair's
     * end) are not worth a reminder or a notice. Teacher names are
     * looked up before the rows are locked, so no call to core holds the locks.
     */
    public int remindOverdue() {
        return remindOverdue(true);
    }

    /**
     * @param telegram the bot is on: with it off only the e-mail intents are written — a Telegram row would wait
     *                 in the queue for nobody and could go out a day late if the bot came back
     */
    public int remindOverdue(boolean telegram) {
        Instant now = clock.instant();
        Map<UUID, String> teacherNames = names.of(requests.findOverdueTeachers(now));
        if (teacherNames.isEmpty()) {
            return 0;
        }
        return count(transactions.execute(tx -> remindOverdue(now, teacherNames, telegram)));
    }

    private int remindOverdue(Instant now, Map<UUID, String> teacherNames, boolean telegram) {
        List<SubstitutionRequest> overdue = requests.findOverdue(now);
        for (SubstitutionRequest request : overdue) {
            request.markReminded(now);
            String key = request.getChangeId() + ":" + request.getDeadline().toEpochMilli();
            boolean lessonOver = LessonTime.isOver(clock, request.getLessonDate(), request.details().endsAt());
            if (!lessonOver) {
                // e-mail also reaches a teacher without Telegram (his request may have come by e-mail)
                mails.toTeacher(EmailKind.SUBSTITUTION_REMINDER, request, request.getTeacherId(), null, false, false,
                        null, reminderKey(request) + ":mail");
                mails.toAdmins(EmailKind.REQUEST_OVERDUE, names.name(teacherNames, request.getTeacherId()),
                        request.getChangeId(), request, null, null, null, null, request.getDeadline(), null,
                        "overdue:" + key + ":mail");
            }
            if (!telegram || request.isWithoutTelegram() || lessonOver) {
                continue;
            }
            chats.teacherChat(request.getTeacherId()).ifPresent(chat -> chats.enqueue(
                    OutboundDraft.text(Recipient.of(chat), DeliveryPurpose.SUBSTITUTION_REMINDER,
                                    SubstitutionTexts.request(request, true, now))
                            .withKeyboard(SubstitutionTexts.buttons(request.getChangeId()))
                            .correlatedWith(request.getChangeId())
                            .dedupBy(reminderKey(request))));
            String text = SubstitutionTexts.adminOverdue(names.name(teacherNames, request.getTeacherId()), request,
                    links.adminChanges(request.getLessonDate()));
            for (ChatBinding admin : chats.adminChats()) {
                chats.enqueue(OutboundDraft.text(Recipient.of(admin), DeliveryPurpose.SUBSTITUTION_ADMIN, text)
                        .correlatedWith(request.getChangeId())
                        .dedupBy("overdue:" + key + ":" + admin.getChatId()));
            }
        }
        if (!overdue.isEmpty()) {
            log.info("{} substitution request(s) passed the deadline without an answer", overdue.size());
        }
        return overdue.size();
    }

    /**
     * Calm warnings about teachers without Telegram: only requests still pending after
     * {@code app.bot.no-telegram-notice-delay} (a seeded or quickly confirmed/published order causes
     * none), only while the lesson is not over, and at most one message per teacher and lesson date for each
     * admin chat — the same teacher's further changes of that date are in the web panel. Runs only with the bot on
     * (without it nobody is marked «without Telegram»: {@link #reportTeachersUnreachableByMail()} warns instead).
     *
     * @return number of (teacher, date) warnings queued
     */
    public int reportTeachersWithoutTelegram() {
        Instant noticedBefore = clock.instant().minus(properties.noTelegramNoticeDelay());
        Map<UUID, String> teacherNames = names.of(requests.findUnreportedWithoutTelegramTeachers(noticedBefore));
        if (teacherNames.isEmpty()) {
            return 0;
        }
        return count(transactions.execute(tx -> reportTeachersWithoutTelegram(noticedBefore, teacherNames)));
    }

    private int reportTeachersWithoutTelegram(Instant noticedBefore, Map<UUID, String> teacherNames) {
        Instant now = clock.instant();
        // rows are locked in change id order (as in remindOverdue), grouped by teacher, date and pair
        List<SubstitutionRequest> due = new ArrayList<>(requests.findUnreportedWithoutTelegram(noticedBefore));
        due.sort(BY_TEACHER_DATE_PAIR);
        Map<TeacherDate, List<SubstitutionRequest>> byTeacherAndDate = new LinkedHashMap<>();
        for (SubstitutionRequest request : due) {
            request.markAdminWarned(now);
            if (!LessonTime.isOver(clock, request.getLessonDate(), request.getEndsAt())) {
                byTeacherAndDate.computeIfAbsent(new TeacherDate(request.getTeacherId(), request.getLessonDate(),
                        request.isNotice()), key -> new ArrayList<>()).add(request);
            }
        }
        if (byTeacherAndDate.isEmpty()) {
            return 0;
        }
        List<ChatBinding> admins = chats.adminChats();
        int warnings = 0;
        for (Map.Entry<TeacherDate, List<SubstitutionRequest>> entry : byTeacherAndDate.entrySet()) {
            TeacherDate key = entry.getKey();
            String name = names.name(teacherNames, key.teacherId());
            String text = SubstitutionTexts.adminNoTelegram(name, entry.getValue(), links.adminChanges(key.date()));
            mails.teacherUnreachable(key.teacherId(), name, key.date(),
                    key.notice(), entry.getValue(), "no-telegram:" + key.teacherId() + ":" + key.date()
                            + (key.notice() ? ":notice" : "") + ":mail");
            boolean queued = false;
            for (ChatBinding admin : admins) {
                queued |= !chats.enqueue(OutboundDraft.text(Recipient.of(admin), DeliveryPurpose.SUBSTITUTION_ADMIN,
                                text)
                        .dedupBy("no-telegram:" + key.teacherId() + ":" + key.date() + (key.notice() ? ":notice:" : ":")
                                + admin.getChatId()))
                        .isEmpty();
            }
            if (queued) {
                warnings++;
            }
        }
        log.info("Teachers without Telegram: {} warning(s) for {} pending request(s)", warnings, due.size());
        return warnings;
    }

    /**
     * Without the bot: warnings about teachers whom no letter reaches (no account, no or an unverified address, or
     * letters of that kind switched off), so the dispatcher knows whom to phone. As calm as
     * {@link #reportTeachersWithoutTelegram()}: only requests and notices still waiting
     * {@code app.bot.no-telegram-notice-delay} after they came or last changed, only while the lesson is not over.
     * Teachers of one lesson date share a letter: while the dispatcher is still deciding a later date, its letter
     * waits for the rest, at most {@link #GATHER}. Every request is checked once; one given to another teacher or
     * sent as the other kind (request or notice) is checked again after the same delay. A teacher who is reachable
     * now, but whose first letter was never written (his address was added in between), gets it here instead. Who
     * the teacher's accounts are is asked before the rows are locked; core unreachable — nothing is marked, the
     * next run tries again.
     *
     * @return number of letters written to the dispatchers
     */
    public int reportTeachersUnreachableByMail() {
        Instant noticedBefore = clock.instant().minus(properties.noTelegramNoticeDelay());
        List<UUID> teachers = requests.findUncheckedByMailTeachers(noticedBefore);
        if (teachers.isEmpty()) {
            return 0;
        }
        Map<UUID, MailReach.Reach> reachOf = new HashMap<>();
        try {
            teachers.forEach(teacher -> reachOf.put(teacher, reach.teacher(teacher)));
        } catch (UpstreamUnavailableException | UpstreamRejectedException e) {
            log.warn("Teachers' e-mail reach is unknown ({}); checked again in a minute", e.getMessage());
            return 0;
        }
        Map<UUID, String> teacherNames = names.of(teachers);
        return count(transactions.execute(tx -> reportTeachersUnreachableByMail(noticedBefore, reachOf,
                teacherNames)));
    }

    private int reportTeachersUnreachableByMail(Instant noticedBefore, Map<UUID, MailReach.Reach> reachOf,
                                                Map<UUID, String> teacherNames) {
        Instant now = clock.instant();
        LocalDate today = LocalDate.now(clock);
        Set<LocalDate> beingDecided = Set.copyOf(requests.findDatesBeingDecided(noticedBefore));
        List<SubstitutionRequest> due = new ArrayList<>(requests.findUncheckedByMail(noticedBefore));
        due.sort(BY_DATE_PAIR);
        Map<DateLetter, Map<UUID, Unreached>> letters = new LinkedHashMap<>();
        int checked = 0;
        int writtenAgain = 0;
        for (SubstitutionRequest request : due) {
            LocalDate date = request.getLessonDate();
            MailReach.Reach teacher = reachOf.get(request.getTeacherId());
            boolean gathering = beingDecided.contains(date) && date.isAfter(today)
                    && request.getUpdatedAt().isAfter(noticedBefore.minus(GATHER));
            if (teacher == null || gathering) {
                // came (or went to another teacher) after the accounts were read, or its letter waits for the rest
                // of the date: a later run checks it
                continue;
            }
            request.markAdminWarned(now);
            checked++;
            if (LessonTime.isOver(clock, date, request.getEndsAt())) {
                continue;
            }
            EmailKind kind = request.isNotice() ? EmailKind.SUBSTITUTION_NOTICE : EmailKind.SUBSTITUTION_REQUEST;
            Optional<MailReach.Obstacle> obstacle = teacher.obstacle(kind);
            if (obstacle.isEmpty()) {
                if (mails.firstLetterAgain(kind, request)) {
                    writtenAgain++;
                }
            } else {
                letters.computeIfAbsent(new DateLetter(date, request.isNotice()), key -> new LinkedHashMap<>())
                        .computeIfAbsent(request.getTeacherId(), id -> new Unreached(id,
                                names.name(teacherNames, id), obstacle.get(), new ArrayList<>()))
                        .requests().add(request);
            }
        }
        letters.forEach((letter, teachers) ->
                mails.teachersNoEmail(letter.date(), letter.notice(), List.copyOf(teachers.values())));
        if (checked > 0) {
            log.info("Teachers unreachable by e-mail: {} letter(s) for {} checked request(s), {} written again to the "
                    + "teacher", letters.size(), checked, writtenAgain);
        }
        return letters.size();
    }

    @Transactional
    public int purgeLessonsBefore(LocalDate before) {
        return requests.deleteLessonsBefore(before);
    }

    private static int count(Integer value) {
        return value == null ? 0 : value;
    }

    private record TeacherDate(UUID teacherId, LocalDate date, boolean notice) {
    }

    /** Teachers whom no letter reaches are reported in one letter per lesson date and kind of request. */
    private record DateLetter(LocalDate date, boolean notice) {
    }
}
