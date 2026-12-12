package ua.vtc.rozklad.notification.preference;

import static ua.vtc.rozklad.notification.preference.ChannelRule.ALWAYS;
import static ua.vtc.rozklad.notification.preference.ChannelRule.NONE;
import static ua.vtc.rozklad.notification.preference.ChannelRule.OFF;
import static ua.vtc.rozklad.notification.preference.ChannelRule.ON;
import static ua.vtc.rozklad.notification.preference.DigestMode.DAILY;
import static ua.vtc.rozklad.notification.preference.DigestMode.IMMEDIATE;
import static ua.vtc.rozklad.notification.preference.DigestMode.WEEKLY;

import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import ua.vtc.rozklad.notification.email.EmailKind;

/**
 * Every kind of notification with its defaults per channel (diploma ROADMAP §5.6, lane 0b-3a). A superset of
 * {@link EmailKind}: the coursework kinds keep their names and take their e-mail defaults from it, the diploma kinds
 * are all declared here up front so later lanes add senders, not enum values.
 *
 * <p>Only a person's deviations from these defaults are stored ({@code notification_preference.overrides}), so a
 * changed default reaches everyone who never touched that kind.
 *
 * <p>{@code personal}: the notification carries data about one student (grades, absences, debts, rating, claims,
 * control period results, a student's substitutions). Such a kind goes to Telegram only through the private chat
 * bound to the addressed account ({@link TelegramTargetPolicy}), never to a group, admin or subscriber chat.
 *
 * <p>{@code urgent}: delivered during quiet hours too (the substitution and security notices of the coursework).
 *
 * <p>The coursework kinds are still sent by their own flows (substitutions, orders, e-mail), which do not consult
 * the router; their Telegram rule describes what those flows do (always or never), so the settings can show it.
 */
public enum NotificationKind {

    // coursework kinds: names and e-mail defaults of EmailKind
    SUBSTITUTION_NOTICE(EmailKind.SUBSTITUTION_NOTICE, ALWAYS),
    SUBSTITUTION_REQUEST(EmailKind.SUBSTITUTION_REQUEST, ALWAYS),
    SUBSTITUTION_CHANGED(EmailKind.SUBSTITUTION_CHANGED, ALWAYS),
    SUBSTITUTION_CANCELLED(EmailKind.SUBSTITUTION_CANCELLED, ALWAYS),
    SUBSTITUTION_REMINDER(EmailKind.SUBSTITUTION_REMINDER, ALWAYS),
    ORDER_TEACHER(EmailKind.ORDER_TEACHER, ALWAYS),
    SECURITY_TELEGRAM_RELINKED(EmailKind.SECURITY_TELEGRAM_RELINKED, ALWAYS),
    GENERATION_FINISHED(EmailKind.GENERATION_FINISHED, ALWAYS),
    SUBSTITUTION_DECLINED(EmailKind.SUBSTITUTION_DECLINED, ALWAYS),
    SUBSTITUTION_OBJECTION(EmailKind.SUBSTITUTION_OBJECTION, ALWAYS),
    REQUEST_OVERDUE(EmailKind.REQUEST_OVERDUE, ALWAYS),
    ABSENCE_REPORTED(EmailKind.ABSENCE_REPORTED, ALWAYS),
    ABSENCE_CANCELLED(EmailKind.ABSENCE_CANCELLED, ALWAYS),
    TEACHER_UNREACHABLE(EmailKind.TEACHER_UNREACHABLE, NONE),
    TEACHER_NO_EMAIL(EmailKind.TEACHER_NO_EMAIL, NONE),
    TEST(EmailKind.TEST, NONE),

    // diploma kinds (their senders arrive in later lanes)
    STUDENT_GRADES_DIGEST(NotificationAudience.STUDENT, true, ON, ON, List.of(IMMEDIATE, DAILY),
            "Нові оцінки", "Оцінки й пропуски за пару, коли викладач закінчив їх ставити, або раз на день."),
    STUDENT_SUBSTITUTION(NotificationAudience.STUDENT, true, ON, ON, List.of(IMMEDIATE),
            "Заміни в моєму розкладі", "Опублікована заміна пари вашої групи чи підгрупи."),
    STUDENT_CONTROL_PERIOD(NotificationAudience.STUDENT, true, ON, ON, List.of(IMMEDIATE, DAILY),
            "Результати контрольного періоду", "Оцінка за контрольний період і з чого вона склалася."),
    STUDENT_DEBT(NotificationAudience.STUDENT, true, ON, ON, List.of(IMMEDIATE),
            "Академічна заборгованість", "З’явилася чи ліквідована заборгованість після закриття відомості."),
    STUDENT_RATING_PUBLISHED(NotificationAudience.STUDENT, true, ON, ON, List.of(IMMEDIATE),
            "Рейтинг опубліковано", "Затверджений рейтинг і ваше місце в ньому."),
    STUDENT_WEEKLY(NotificationAudience.STUDENT, true, ON, OFF, List.of(WEEKLY),
            "Підсумок тижня", "Оцінки, пропуски й заборгованості за тиждень одним повідомленням."),
    CLAIM_SUBMITTED(NotificationAudience.ADMIN, true, ON, ON, List.of(IMMEDIATE, DAILY),
            "Нова заява щодо рейтингу", "Студент подав заяву про додаткові бали чи перегляд рейтингу."),
    CLAIM_DECIDED(NotificationAudience.STUDENT, true, ON, ON, List.of(IMMEDIATE),
            "Рішення щодо заяви", "Вашу заяву щодо рейтингу розглянуто."),
    JOURNAL_REMINDER(NotificationAudience.TEACHER, false, ON, ON, List.of(IMMEDIATE),
            "Нагадування про журнал", "Пара минула, а відвідування в журналі ще не позначено."),
    CURATOR_DAILY(NotificationAudience.CURATOR, true, ON, ON, List.of(DAILY),
            "Щоденне зведення групи", "Пропуски й оцінки вашої групи за день (лише в дні, коли щось сталося)."),
    CURATOR_THRESHOLD(NotificationAudience.CURATOR, true, ON, ON, List.of(IMMEDIATE, DAILY),
            "Поріг пропусків", "Студент вашої групи перейшов поріг пропусків без поважної причини."),
    CURATOR_DEBTS(NotificationAudience.CURATOR, true, ON, OFF, List.of(DAILY, WEEKLY),
            "Заборгованості групи", "Нові й ліквідовані заборгованості студентів вашої групи."),
    DOCUMENT_READY(NotificationAudience.ANYONE, false, ALWAYS, OFF, List.of(IMMEDIATE),
            "Документ готовий", "Замовлений документ сформовано, його можна завантажити.");

    private final EmailKind emailKind;
    private final NotificationAudience audience;
    private final boolean personal;
    private final boolean urgent;
    private final Map<Channel, ChannelRule> rules;
    private final List<DigestMode> digestModes;
    private final String label;
    private final String description;

    /** A coursework kind: e-mail rule from {@link EmailKind}, no inbox, never personal, urgent. */
    NotificationKind(EmailKind emailKind, ChannelRule telegram) {
        this.emailKind = emailKind;
        this.audience = switch (emailKind.audience()) {
            case TEACHER -> NotificationAudience.TEACHER;
            case ADMIN -> NotificationAudience.ADMIN;
            case SELF -> NotificationAudience.SELF;
        };
        this.personal = false;
        this.urgent = true;
        this.rules = Map.of(Channel.INAPP, NONE, Channel.TELEGRAM, telegram,
                Channel.EMAIL, ChannelRule.of(emailKind.defaultOn(), emailKind.switchable()));
        this.digestModes = List.of(IMMEDIATE);
        this.label = emailKind.label();
        this.description = emailKind.description();
    }

    /** A diploma kind: inbox and Telegram, no letters yet, respects quiet hours. */
    NotificationKind(NotificationAudience audience, boolean personal, ChannelRule inApp, ChannelRule telegram,
                     List<DigestMode> digestModes, String label, String description) {
        this.emailKind = null;
        this.audience = audience;
        this.personal = personal;
        this.urgent = false;
        this.rules = Map.of(Channel.INAPP, inApp, Channel.TELEGRAM, telegram, Channel.EMAIL, NONE);
        this.digestModes = List.copyOf(digestModes);
        this.label = label;
        this.description = description;
    }

    public NotificationAudience audience() {
        return audience;
    }

    public boolean personal() {
        return personal;
    }

    public boolean urgent() {
        return urgent;
    }

    /** The rule with the bot on (the e-mail defaults of {@link EmailKind#defaultOn()}). */
    public ChannelRule rule(Channel channel) {
        return rules.get(Objects.requireNonNull(channel, "channel"));
    }

    /**
     * The rule of this instance: without the bot ({@code telegram} false) letters are the only push channel, so a
     * coursework kind takes its e-mail default from {@link EmailKind#defaultOn(boolean)}.
     */
    public ChannelRule rule(Channel channel, boolean telegram) {
        if (channel == Channel.EMAIL && emailKind != null) {
            return ChannelRule.of(emailKind.defaultOn(telegram), emailKind.switchable());
        }
        return rule(channel);
    }

    /** The person may change at least one channel or the digest mode. */
    public boolean switchable() {
        return Arrays.stream(Channel.values()).anyMatch(channel -> rule(channel).switchable())
                || digestModes.size() > 1;
    }

    /** Shown in the settings (the test letter is not a kind anybody subscribes to). */
    public boolean listed() {
        return audience != NotificationAudience.SELF;
    }

    /** Listed on an instance with the bot on or off: a coursework kind that needs the bot (or its absence) is not. */
    public boolean listed(boolean telegram) {
        return listed() && (emailKind == null || emailKind.availableWith(telegram));
    }

    /** Supported modes, the default first. */
    public List<DigestMode> digestModes() {
        return digestModes;
    }

    public DigestMode defaultDigestMode() {
        return digestModes.getFirst();
    }

    /** The coursework e-mail kind of the same name; empty for diploma kinds. */
    public Optional<EmailKind> emailKind() {
        return Optional.ofNullable(emailKind);
    }

    public String label() {
        return label;
    }

    public String description() {
        return description;
    }

    public static NotificationKind of(EmailKind kind) {
        return valueOf(kind.name());
    }

    public static Optional<NotificationKind> parse(String name) {
        return Arrays.stream(values()).filter(kind -> kind.name().equals(name)).findFirst();
    }
}
