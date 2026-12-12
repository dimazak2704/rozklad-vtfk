package ua.vtc.rozklad.notification.bot.menu;

import static ua.vtc.rozklad.notification.text.Html.b;
import static ua.vtc.rozklad.notification.text.Html.escape;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.format.DateTimeFormatter;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.binding.ChatBindings;
import ua.vtc.rozklad.notification.bot.BotReplies;
import ua.vtc.rozklad.notification.core.CoreClient;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.BotGrade;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.BotLesson;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.StudentBotSummary;
import ua.vtc.rozklad.notification.core.UpstreamRejectedException;
import ua.vtc.rozklad.notification.core.UpstreamUnavailableException;
import ua.vtc.rozklad.notification.preference.RoutedDeliveryCheck;
import ua.vtc.rozklad.notification.shared.ChatIds;
import ua.vtc.rozklad.notification.text.Plurals;
import ua.vtc.rozklad.notification.text.UaDates;
import ua.vtc.rozklad.notification.text.WebLinks;

/**
 * What the student's menu shows in his private chat (diploma S-03, lane 2-4a): today's pairs of his subgroup, the
 * semester summary per discipline, the semester's absences, where to change notifications. One person's data: only for a chat bound
 * to a student's account ({@code BindingType.STUDENT}); the student comes from that binding, never from the message,
 * and core must still link the binding's account to that student with the account on (as for routed pushes).
 * Deep links carry {@code ?from=tg}.
 */
@Component
public class StudentBotViews {

    static final String UNAVAILABLE = "😕 Не вдалося отримати ваші дані. Спробуйте за кілька хвилин або відкрийте сайт.";
    static final String NOT_A_STUDENT = "Цей розділ — для студентів, які підключили Telegram у профілі на сайті.";

    private static final Logger log = LoggerFactory.getLogger(StudentBotViews.class);

    private final ChatBindings bindings;
    private final CoreClient core;
    private final BotReplies replies;
    /** Lazy: the menu collects the items that use these views. */
    private final ObjectProvider<BotMenu> menu;
    private final WebLinks links;
    private final RoutedDeliveryCheck students;

    StudentBotViews(ChatBindings bindings, CoreClient core, BotReplies replies,
                    ObjectProvider<BotMenu> menu, WebLinks links, RoutedDeliveryCheck students) {
        this.bindings = bindings;
        this.core = core;
        this.replies = replies;
        this.menu = menu;
        this.links = links;
        this.students = students;
    }

    /** «Сьогодні» of a student: his subgroup's pairs, a published substitution marked. */
    public void today(long chatId) {
        summary(chatId).ifPresent(summary -> {
            StringBuilder text = new StringBuilder("📅 ").append(b("Сьогодні"));
            if (summary.date() != null) {
                text.append(", ").append(escape(UaDates.weekdayDayMonth(summary.date())));
            }
            if (summary.groupCode() != null) {
                text.append(" · ").append(escape(summary.groupCode()));
            }
            text.append("\n\n");
            if (summary.today() != null && !summary.today().studyDay()) {
                text.append("Сьогодні не навчальний день");
                if (notBlank(summary.today().note())) {
                    text.append(": ").append(escape(summary.today().note().strip()));
                }
                text.append('\n');
            } else if (summary.lessons().isEmpty()) {
                text.append("Пар сьогодні немає 🎉");
            }
            for (BotLesson lesson : summary.lessons()) {
                text.append(lesson.changed() ? "🔁 " : "").append(b(lesson.pair() + " пара"));
                String time = time(lesson);
                if (!time.isEmpty()) {
                    text.append(" · ").append(escape(time));
                }
                text.append(" — ").append(escape(nullToEmpty(lesson.discipline())));
                if (lesson.online()) {
                    text.append(", онлайн");
                } else if (notBlank(lesson.room())) {
                    text.append(", ауд. ").append(escape(lesson.room()));
                }
                if (lesson.changed()) {
                    text.append(" (заміна)");
                }
                text.append('\n');
            }
            send(chatId, text.toString().stripTrailing() + links.line("/s?from=tg", "Відкрити мій розклад"));
        });
    }

    /** «Мої оцінки»: average, graded count and the last КП per discipline. */
    public void grades(long chatId) {
        summary(chatId).ifPresent(summary -> {
            StringBuilder text = new StringBuilder("📊 ").append(b("Мої оцінки")).append("\n\n");
            if (summary.grades().isEmpty()) {
                text.append("Оцінок поки немає.");
            }
            for (BotGrade grade : summary.grades()) {
                text.append(b(nullToEmpty(grade.discipline())));
                if (grade.average() != null) {
                    text.append(" · середній ").append(escape(number(grade.average())));
                }
                StringBuilder details = new StringBuilder();
                if (grade.gradedCount() > 0) {
                    details.append("оцінок: ").append(grade.gradedCount());
                }
                if (grade.lastControlPeriod() != null) {
                    details.append(details.isEmpty() ? "" : ", ").append("КП ").append(number(grade.lastControlPeriod()));
                }
                if (grade.notCertified() > 0) {
                    details.append(details.isEmpty() ? "" : ", ").append("н/а: ").append(grade.notCertified());
                }
                if (!details.isEmpty()) {
                    text.append("\n      ").append(escape(details.toString()));
                }
                text.append('\n');
            }
            send(chatId, text.toString().stripTrailing() + links.line("/s/grades?from=tg", "Відкрити всі оцінки"));
        });
    }

    /** «Мої пропуски»: hours this semester, how many without an excuse. */
    public void absences(long chatId) {
        summary(chatId).ifPresent(summary -> {
            String text = "🚫 " + b("Мої пропуски") + "\n\n";
            if (summary.absences() == null || summary.absences().hours() == 0) {
                text += "У цьому семестрі пропусків немає 👏";
            } else {
                int hours = summary.absences().hours();
                int unexcused = summary.absences().unexcusedHours();
                text += "Пропущено " + b(hours + " " + Plurals.of(hours, "година", "години", "годин"))
                        + ", з них без поважної причини — " + b(String.valueOf(unexcused)) + ".";
            }
            send(chatId, text + links.line("/s/absences?from=tg", "Відкрити пропуски"));
        });
    }

    /** «Налаштування»: notifications are chosen on the site; the chat is switched off with /stop. */
    public void settings(long chatId) {
        if (studentOf(chatId).isEmpty()) {
            send(chatId, NOT_A_STUDENT);
            return;
        }
        send(chatId, "⚙️ " + b("Налаштування") + "\n\n"
                + "Які сповіщення приходять сюди (нові оцінки, заміни) і коли — одразу чи ввечері о 19:00 — "
                + "оберіть на сайті. Уночі (22:00–07:30) бот мовчить.\n"
                + "Відʼєднати цей чат: /stop"
                + links.line("/s/notifications?from=tg", "Відкрити налаштування сповіщень"));
    }

    private Optional<StudentBotSummary> summary(long chatId) {
        Optional<ChatBinding> binding = bindings.studentBinding(chatId);
        if (binding.isEmpty()) {
            send(chatId, NOT_A_STUDENT);
            return Optional.empty();
        }
        try {
            if (!stillTheStudents(binding.get())) {
                send(chatId, NOT_A_STUDENT);
                return Optional.empty();
            }
            Optional<StudentBotSummary> summary = core.studentBotSummary(binding.get().getStudentId())
                    .filter(found -> binding.get().getAccountId().equals(found.accountId()));
            if (summary.isEmpty()) {
                send(chatId, NOT_A_STUDENT);
            }
            return summary;
        } catch (UpstreamUnavailableException | UpstreamRejectedException e) {
            log.warn("Student bot summary unavailable: {}", e.getMessage());
            send(chatId, UNAVAILABLE);
            return Optional.empty();
        }
    }

    /**
     * Core still links the chat's account to its student and the account is on (the check of routed pushes). A chat
     * left over from a corrected link loses its binding; a switched-off account only gets refused, so switching it
     * back on restores the chat.
     */
    private boolean stillTheStudents(ChatBinding binding) {
        Optional<String> refusal = students.studentChatRefusal(binding);
        if (refusal.isEmpty()) {
            return true;
        }
        if (RoutedDeliveryCheck.STUDENT_GONE.equals(refusal.get())) {
            bindings.unlinkStudent(binding.getStudentId());
        }
        log.info("Student menu refused in chat {}: {}", ChatIds.mask(binding.getChatId()), refusal.get());
        return false;
    }

    private Optional<UUID> studentOf(long chatId) {
        return bindings.studentBinding(chatId).map(ChatBinding::getStudentId);
    }

    private void send(long chatId, String html) {
        BotMenu keyboard = menu.getIfAvailable();
        replies.send(chatId, html, keyboard == null ? null : keyboard.keyboard(chatId));
    }

    private static final DateTimeFormatter HH_MM = DateTimeFormatter.ofPattern("HH:mm");

    /** «08:30–09:50», empty when core sent no times. */
    static String time(BotLesson lesson) {
        if (lesson.startsAt() == null || lesson.endsAt() == null) {
            return "";
        }
        return HH_MM.format(lesson.startsAt()) + "–" + HH_MM.format(lesson.endsAt());
    }

    /** «4,33», «4», «4,5»: at most two decimals, Ukrainian comma. */
    static String number(BigDecimal value) {
        BigDecimal rounded = value.setScale(2, RoundingMode.HALF_UP).stripTrailingZeros();
        return (rounded.scale() < 0 ? rounded.setScale(0) : rounded).toPlainString().replace('.', ',');
    }

    private static boolean notBlank(String text) {
        return text != null && !text.isBlank();
    }

    private static String nullToEmpty(String text) {
        return text == null ? "" : text;
    }
}
