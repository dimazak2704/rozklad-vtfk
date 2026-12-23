package ua.vtc.rozklad.notification.email;

import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import ua.vtc.rozklad.notification.email.MailModels.AbsenceMail;
import ua.vtc.rozklad.notification.email.MailModels.AdminSubstitutionMail;
import ua.vtc.rozklad.notification.email.MailModels.GenerationMail;
import ua.vtc.rozklad.notification.email.MailModels.OrderMail;
import ua.vtc.rozklad.notification.email.MailModels.RelinkedMail;
import ua.vtc.rozklad.notification.email.MailModels.SubstitutionMail;
import ua.vtc.rozklad.notification.email.MailModels.TestMail;
import ua.vtc.rozklad.notification.email.MailModels.UnreachableMail;

/**
 * Every kind of letter with its defaults (docs/modules/notification.md «E-mail»). The defaults live here and
 * only a person's deviations are stored ({@code email_preference.overrides}), so a changed default reaches
 * everyone who never touched that kind.
 *
 * <p>Some kinds depend on the Telegram bot ({@code TELEGRAM_ENABLED}, {@link EmailKinds}): the warning about a
 * teacher without Telegram and the security notice about a re-linked chat exist only with the bot; without it the
 * warning is about a teacher whom no letter reaches ({@link #TEACHER_NO_EMAIL}), and the teacher's order rows and
 * the dispatchers' absence letters are on by default, because letters are then the only push channel.
 *
 * <p>{@code followsChange}: a letter about a teacher's substitution. It waits {@code app.mail.settle-delay}
 * before it is sent, a newer letter of the same change replaces it while it waits, and it is checked against the
 * change right before sending ({@link EmailRelevance}).
 */
public enum EmailKind {

    SUBSTITUTION_NOTICE(EmailAudience.TEACHER, true, true, true, SubstitutionMail.class,
            "Вам поставили заміну", "Нова заміна, про яку диспетчер повідомляє (можна відповісти «Не можу»)."),
    SUBSTITUTION_REQUEST(EmailAudience.TEACHER, true, true, true, SubstitutionMail.class,
            "Прохання про заміну", "Заміна, яку треба підтвердити до строку."),
    SUBSTITUTION_CHANGED(EmailAudience.TEACHER, true, true, true, SubstitutionMail.class,
            "Заміну змінено", "Диспетчер змінив аудиторію чи інші деталі заміни, про яку ви вже отримали лист."),
    SUBSTITUTION_CANCELLED(EmailAudience.TEACHER, true, true, true, SubstitutionMail.class,
            "Заміну скасовано", "Заміну, про яку ви отримали лист, скасовано або передано іншому викладачу."),
    SUBSTITUTION_REMINDER(EmailAudience.TEACHER, true, true, true, SubstitutionMail.class,
            "Нагадування про відповідь", "Строк підтвердити заміну минув, а відповіді ще немає."),
    ORDER_TEACHER(EmailAudience.TEACHER, false, true, false, OrderMail.class,
            "Розпорядження з вашими змінами", "Рядки опублікованого розпорядження, що стосуються вас."),
    SECURITY_TELEGRAM_RELINKED(EmailAudience.TEACHER, true, false, false, RelinkedMail.class,
            "Telegram підключено в іншому чаті", "Попередження безпеки: його не можна вимкнути."),
    GENERATION_FINISHED(EmailAudience.ADMIN, true, true, false, GenerationMail.class,
            "Генерацію розкладу завершено", "Генератор закінчив роботу, не впорався або його зупинили."),
    SUBSTITUTION_DECLINED(EmailAudience.ADMIN, true, true, false, AdminSubstitutionMail.class,
            "Відмова від заміни", "Викладач не може взяти заміну: потрібен інший варіант."),
    SUBSTITUTION_OBJECTION(EmailAudience.ADMIN, true, true, false, AdminSubstitutionMail.class,
            "Потрібне виправлення розпорядження", "Викладач не може взяти заміну з опублікованого розпорядження."),
    REQUEST_OVERDUE(EmailAudience.ADMIN, true, true, false, AdminSubstitutionMail.class,
            "Немає відповіді на запит заміни", "Строк підтвердження минув, а викладач не відповів."),
    ABSENCE_REPORTED(EmailAudience.ADMIN, false, true, false, AbsenceMail.class,
            "Відсутність викладача", "Викладач повідомив про відсутність (причина в листі не вказується)."),
    ABSENCE_CANCELLED(EmailAudience.ADMIN, false, true, false, AbsenceMail.class,
            "Відсутність скасовано", "Викладач скасував свою відсутність."),
    TEACHER_UNREACHABLE(EmailAudience.ADMIN, false, true, false, UnreachableMail.class,
            "Викладач без Telegram", "Викладач не підключив Telegram, тож про заміну треба сказати самим."),
    TEACHER_NO_EMAIL(EmailAudience.ADMIN, true, true, false, UnreachableMail.class,
            "Викладач не отримає листа", "У викладача немає підтвердженої пошти, листи вимкнено або лист не вдалося "
            + "доставити, тож про заміну треба сказати самим."),
    TEST(EmailAudience.SELF, true, false, false, TestMail.class,
            "Тестовий лист", "Перевірка, що листи доходять.");

    private final EmailAudience audience;
    private final boolean defaultOn;
    private final boolean switchable;
    private final boolean followsChange;
    private final Class<? extends MailModels.MailModel> model;
    private final String label;
    private final String description;

    EmailKind(EmailAudience audience, boolean defaultOn, boolean switchable, boolean followsChange,
              Class<? extends MailModels.MailModel> model, String label, String description) {
        this.audience = audience;
        this.defaultOn = defaultOn;
        this.switchable = switchable;
        this.followsChange = followsChange;
        this.model = model;
        this.label = label;
        this.description = description;
    }

    public EmailAudience audience() {
        return audience;
    }

    /** On for a person who never changed it, with the bot on (see {@link #defaultOn(boolean)}). */
    public boolean defaultOn() {
        return defaultOn;
    }

    /**
     * On for a person who never changed it: without the bot letters are the only push channel, so the teacher's
     * rows of an order and the dispatchers' absence letters are on too.
     */
    public boolean defaultOn(boolean telegram) {
        return defaultOn
                || !telegram && (this == ORDER_TEACHER || this == ABSENCE_REPORTED || this == ABSENCE_CANCELLED);
    }

    /** The kind exists with the bot on ({@code telegram}) or off: Telegram warnings only with it, e-mail ones only without. */
    public boolean availableWith(boolean telegram) {
        return switch (this) {
            case TEACHER_UNREACHABLE, SECURITY_TELEGRAM_RELINKED -> telegram;
            case TEACHER_NO_EMAIL -> !telegram;
            default -> true;
        };
    }

    /** A person may switch it off (or on); a security notice and the test letter cannot be switched. */
    public boolean switchable() {
        return switchable;
    }

    public boolean followsChange() {
        return followsChange;
    }

    /**
     * Goes before the others when letters to one address queue up (the limit lets one through every few minutes):
     * somebody has to act on it or waits for it. An absence, an order or a finished generation can come a little later.
     */
    public boolean urgent() {
        return switch (this) {
            case ORDER_TEACHER, GENERATION_FINISHED, ABSENCE_REPORTED, ABSENCE_CANCELLED -> false;
            default -> true;
        };
    }

    /** Shown on the settings page (the test letter is not a kind anybody subscribes to). */
    public boolean listed() {
        return audience != EmailAudience.SELF;
    }

    public Class<? extends MailModels.MailModel> model() {
        return model;
    }

    public String label() {
        return label;
    }

    public String description() {
        return description;
    }

    public static Optional<EmailKind> parse(String name) {
        return Arrays.stream(values()).filter(kind -> kind.name().equals(name)).findFirst();
    }

    public static List<EmailKind> listedFor(EmailAudience audience) {
        return Arrays.stream(values()).filter(kind -> kind.listed() && kind.audience == audience).toList();
    }
}
