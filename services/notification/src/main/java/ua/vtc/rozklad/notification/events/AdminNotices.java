package ua.vtc.rozklad.notification.events;

import static ua.vtc.rozklad.notification.text.Html.b;
import static ua.vtc.rozklad.notification.text.Html.escape;

import java.math.BigDecimal;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.contracts.AbsenceSource;
import ua.vtc.rozklad.contracts.GenerationStatus;
import ua.vtc.rozklad.contracts.events.AbsenceCancelled;
import ua.vtc.rozklad.contracts.events.AbsenceReported;
import ua.vtc.rozklad.contracts.events.GenerationCompleted;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.binding.ChatBindings;
import ua.vtc.rozklad.notification.delivery.DeliveryPurpose;
import ua.vtc.rozklad.notification.delivery.OutboundDraft;
import ua.vtc.rozklad.notification.delivery.Outbox;
import ua.vtc.rozklad.notification.delivery.Recipient;
import ua.vtc.rozklad.notification.email.EmailKind;
import ua.vtc.rozklad.notification.email.EmailNotices;
import ua.vtc.rozklad.notification.email.MailModels.AbsenceMail;
import ua.vtc.rozklad.notification.email.MailModels.GenerationMail;
import ua.vtc.rozklad.notification.email.MailModels.Penalty;
import ua.vtc.rozklad.notification.email.MailTexts;
import ua.vtc.rozklad.notification.text.UaDates;
import ua.vtc.rozklad.notification.text.WebLinks;

/**
 * Service messages for admin chats: new absences, absences a teacher withdrew and finished timetable generations.
 * The dispatchers' e-mail intents of the same events are written here too (absences only once somebody switched
 * them on). The one who registered or withdrew an absence (a dispatcher who is the absent teacher himself) gets no
 * letter about it; the other dispatchers do.
 */
@Service
public class AdminNotices {

    private static final int MAX_ERROR = 300;
    /** A number of a formatted solver score such as {@code 0hard/-35soft}. */
    private static final Pattern SCORE_NUMBER = Pattern.compile("[-+]?\\d+(?:\\.\\d+)?");

    private final ChatBindings bindings;
    private final Outbox outbox;
    private final WebLinks links;
    private final EmailNotices mail;

    public AdminNotices(ChatBindings bindings, Outbox outbox, WebLinks links, EmailNotices mail) {
        this.bindings = bindings;
        this.outbox = outbox;
        this.links = links;
        this.mail = mail;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void onAbsenceReported(AbsenceReported event) {
        String teacher = event.teacherName() == null || event.teacherName().isBlank() ? "Викладач" : event.teacherName();
        AbsenceMail letter = new AbsenceMail(event.absenceId(), teacher, event.dateFrom(), event.dateTo(),
                pairs(event.pairs()), source(event.source()), event.affectedLessons());
        String text = "🤒 " + b("Відсутність викладача") + "\n"
                + escape(teacher) + " — " + escape(UaDates.range(event.dateFrom(), event.dateTo()))
                + " (" + pairs(event.pairs()) + ")"
                + "\nДжерело: " + source(event.source())
                + (letter.withoutLessons()
                        ? "\nЗа розкладом у цей час пар у викладача немає, заміни поки не потрібні."
                        : "\nПідберіть заміни.") + links.adminChanges(event.dateFrom());
        send(text, DeliveryPurpose.ABSENCE_ADMIN, event.eventId(), "absence");
        mail.toAdmins(EmailKind.ABSENCE_REPORTED, letter, event.absenceId(), event.eventId(),
                EmailNotices.eventKey(event.eventId(), "absence"), event.actorAccountId());
    }

    /**
     * The teacher withdrew an absence (cabinet). Core has already cancelled its changes that are not in a published
     * order; changes of a published order stay, so the dispatcher checks them. A dispatcher's own cancel is silent.
     * Whoever cancelled it, a letter about the absence that has not left yet is dropped.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void onAbsenceCancelled(AbsenceCancelled event) {
        String teacher = event.teacherName() == null || event.teacherName().isBlank() ? "Викладач" : event.teacherName();
        AbsenceMail letter = new AbsenceMail(event.absenceId(), teacher, event.dateFrom(), event.dateTo(),
                pairs(event.pairs()), source(event.cancelledBy()));
        mail.absenceWithdrawn(letter, event.eventId(), EmailNotices.eventKey(event.eventId(), "absence-withdrawn"));
        if (event.cancelledBy() == AbsenceSource.ADMIN) {
            return;
        }
        String text = "↩️ " + b("Відсутність скасовано") + "\n"
                + escape(teacher) + " — " + escape(UaDates.range(event.dateFrom(), event.dateTo()))
                + " (" + pairs(event.pairs()) + ")"
                + "\nСкасовано через: " + source(event.cancelledBy())
                + "\n" + MailTexts.ABSENCE_CANCELLED_CHANGES
                + "\n" + MailTexts.ABSENCE_CANCELLED_CHECK + links.adminChanges(event.dateFrom());
        send(text, DeliveryPurpose.ABSENCE_ADMIN, event.eventId(), "absence-cancelled");
        mail.toAdmins(EmailKind.ABSENCE_CANCELLED, letter, event.absenceId(), event.eventId(),
                EmailNotices.eventKey(event.eventId(), "absence-cancelled"), event.actorAccountId());
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void onGenerationCompleted(GenerationCompleted event) {
        String text = switch (event.status()) {
            case SOLVED -> "🧩 " + b("Генерацію розкладу завершено")
                    + "\nЖорсткі порушення: " + Math.abs(event.hardScore())
                    + " · штраф м’яких обмежень: " + Math.abs(event.softScore())
                    + topPenalties(event.analysis())
                    + "\nРезультат уже збережено як чернетку — відкрийте й перегляньте її." + links.adminGeneration();
            case FAILED -> "⚠️ " + b("Генерація розкладу не вдалася")
                    + (event.error() == null || event.error().isBlank() ? "" : "\n" + escape(truncate(event.error())))
                    + links.adminGeneration();
            // «Зупинити» на запущеній задачі: найкращий розклад повертається, і core зберігає його чернеткою
            case CANCELLED -> event.assignments().isEmpty()
                    ? "⏹ " + b("Генерацію розкладу скасовано.") + links.adminGeneration()
                    : "⏹ " + b("Генерацію розкладу зупинено")
                            + "\nНайкращий знайдений варіант збережено як чернетку (жорсткі порушення: "
                            + Math.abs(event.hardScore()) + ")." + links.adminGeneration();
            case QUEUED, RUNNING -> null;
        };
        if (text != null) {
            send(text, DeliveryPurpose.GENERATION_ADMIN, event.eventId(), "generation");
            List<Penalty> penalties = MailTexts.topPenalties(event.analysis().stream()
                    .filter(AdminNotices::counted)
                    .map(score -> new Penalty(score.constraint(), score.matchCount()))
                    .toList());
            // зупинена задача з розкладом: core зберіг найкращий варіант, як і розв'язану
            boolean keptBest = event.status() == GenerationStatus.CANCELLED && !event.assignments().isEmpty();
            mail.toAdmins(EmailKind.GENERATION_FINISHED, new GenerationMail(event.jobId(), event.status().name(),
                            Math.abs(event.hardScore()), Math.abs(event.softScore()), penalties, event.error(),
                            keptBest, event.stopReason() == null ? null : event.stopReason().name()),
                    event.jobId(), event.eventId(), EmailNotices.eventKey(event.eventId(), "generation"));
        }
    }

    private void send(String text, DeliveryPurpose purpose, UUID eventId, String part) {
        for (ChatBinding admin : bindings.adminChats()) {
            outbox.enqueue(OutboundDraft.text(Recipient.of(admin), purpose, text).forEvent(eventId, part));
        }
    }

    static String pairs(List<Integer> pairs) {
        if (pairs == null || pairs.isEmpty()) {
            return "увесь день";
        }
        List<Integer> sorted = pairs.stream().sorted().toList();
        return sorted.size() == 1
                ? sorted.getFirst() + " пара"
                : "пари " + sorted.stream().map(String::valueOf).collect(Collectors.joining(", "));
    }

    static String source(AbsenceSource source) {
        return switch (source) {
            case WEB -> "кабінет викладача";
            case BOT -> "Telegram-бот";
            case ADMIN -> "диспетчер";
        };
    }

    /**
     * Whether a score row is a penalty the run counted: not a reward, and not a rule switched off by a zero weight
     * («Не враховувати»), which the solver still lists with its matches but a zero score. A row without a score
     * (older events) counts, as before.
     */
    static boolean counted(GenerationCompleted.ConstraintScore score) {
        if (Boolean.TRUE.equals(score.bonus())) {
            return false;
        }
        if (score.score() == null) {
            return true;
        }
        Matcher numbers = SCORE_NUMBER.matcher(score.score());
        boolean any = false;
        while (numbers.find()) {
            any = true;
            if (new BigDecimal(numbers.group()).signum() != 0) {
                return true;
            }
        }
        return !any;
    }

    static String topPenalties(List<GenerationCompleted.ConstraintScore> analysis) {
        List<GenerationCompleted.ConstraintScore> top = analysis.stream()
                .filter(score -> score.matchCount() > 0)
                .filter(AdminNotices::counted)
                .sorted(Comparator.comparingInt(GenerationCompleted.ConstraintScore::matchCount).reversed())
                .limit(3)
                .toList();
        if (top.isEmpty()) {
            return "";
        }
        return "\nНайбільше порушень:\n" + top.stream()
                .map(score -> "• " + escape(score.constraint()) + " — " + score.matchCount())
                .collect(Collectors.joining("\n"));
    }

    private static String truncate(String text) {
        return text.length() <= MAX_ERROR ? text : text.substring(0, MAX_ERROR - 1) + "…";
    }
}
