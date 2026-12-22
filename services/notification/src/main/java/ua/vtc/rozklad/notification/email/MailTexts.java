package ua.vtc.rozklad.notification.email;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.config.InfrastructureConfig;
import ua.vtc.rozklad.notification.email.MailContent.Detail;
import ua.vtc.rozklad.notification.email.MailContent.Link;
import ua.vtc.rozklad.notification.email.MailContent.Row;
import ua.vtc.rozklad.notification.email.MailContent.Stat;
import ua.vtc.rozklad.notification.email.MailContent.Ticket;
import ua.vtc.rozklad.notification.email.MailContent.Tone;
import ua.vtc.rozklad.notification.email.MailModels.AbsenceMail;
import ua.vtc.rozklad.notification.email.MailModels.AdminSubstitutionMail;
import ua.vtc.rozklad.notification.email.MailModels.GenerationMail;
import ua.vtc.rozklad.notification.email.MailModels.MailModel;
import ua.vtc.rozklad.notification.email.MailModels.OrderMail;
import ua.vtc.rozklad.notification.email.MailModels.Penalty;
import ua.vtc.rozklad.notification.email.MailModels.RelinkedMail;
import ua.vtc.rozklad.notification.email.MailModels.SubstitutionMail;
import ua.vtc.rozklad.notification.email.MailModels.TestMail;
import ua.vtc.rozklad.notification.email.MailModels.UnreachableMail;
import ua.vtc.rozklad.notification.email.MailModels.UnreachableTeacher;
import ua.vtc.rozklad.notification.email.MailReach.Obstacle;
import ua.vtc.rozklad.notification.text.ChangeNoun;
import ua.vtc.rozklad.notification.text.Pairs;
import ua.vtc.rozklad.notification.text.Plurals;
import ua.vtc.rozklad.notification.text.UaDates;

/**
 * Ukrainian wording of every letter (subject, badge, title, lead, the lesson card, what to do, the link). Plain
 * text only: the templates escape it for HTML. The letters read like a short note from the teaching office: the
 * title says what happened, one sentence says which lesson, the card carries the facts, one line says what to do.
 * No greeting (an account name is a nominative full name or «Адміністратор») and no «sent automatically» footer.
 *
 * <p>Subjects read «what: which lesson» («Вам поставили заміну: пн, 16 листопада, 3 пара, 4КІ1»); dispatcher
 * letters put the teacher first («Відмова від заміни: Непийвода М.В., пн, 16 листопада, 3 пара, 4КІ1»). The
 * wording never assumes the teacher's gender, and never says whether a reply to the letter is read: with
 * {@code MAIL_REPLY_TO} set it reaches a person, without it nobody.
 */
@Component
public class MailTexts {

    static final String NOTICE_HINT = "Якщо не зможете, натисніть «Не можу» в кабінеті або в Telegram: "
            + "диспетчер шукатиме інший варіант.";
    static final String REQUEST_HINT = "Підтвердити чи відмовитися можна в кабінеті або в Telegram.";
    /** The same hints without the bot ({@code TELEGRAM_ENABLED=false}): the cabinet is the only place to answer. */
    static final String NOTICE_HINT_CABINET = "Якщо не зможете, натисніть «Не можу» в кабінеті: "
            + "диспетчер шукатиме інший варіант.";
    static final String REQUEST_HINT_CABINET = "Підтвердити чи відмовитися можна в кабінеті.";
    /** After «Заміна вже підтверджена». */
    static final String CONFIRMED_HINT = ", відповідати ще раз не треба.";
    static final String REVIEW_RESULT = "Результат збережено як чернетку. Перегляньте його й опублікуйте "
            + "в розділі «Розклад».";
    static final String REVIEW_CONFLICTS = "Чернетку збережено. Перегляньте конфлікти в редакторі перед публікацією.";
    static final String TOP_PENALTIES = "Найчастіші порушення";
    /**
     * What core did with the changes of a withdrawn absence ({@code ChangeCommands.cancelForAbsence}): open and
     * declined ones are cancelled, APPLIED ones stay. The event does not say whether any APPLIED change exists,
     * so the second sentence is conditional (usually there is none: a teacher withdraws only a future absence).
     * These two are the cabinet/Telegram notice's ({@code AdminNotices}); the letter has its own shorter pair.
     */
    public static final String ABSENCE_CANCELLED_CHANGES = "Якщо для цієї відсутності вже були зміни, "
            + "яких ще немає в опублікованому розпорядженні, їх скасовано автоматично.";
    public static final String ABSENCE_CANCELLED_CHECK = "Якщо якісь зміни вже були в опублікованому "
            + "розпорядженні, вони лишилися: перевірте їх на сторінці «Заміни» й за потреби змініть рішення.";
    static final String MAIL_ABSENCE_CHANGES = "Якщо під цю відсутність уже готували заміни, неопубліковані "
            + "скасовано автоматично.";
    static final String MAIL_ABSENCE_CHECK = "Якщо якісь із них уже є в опублікованому розпорядженні, вони "
            + "лишилися: перевірте їх і за потреби змініть рішення.";
    /** The first sentence of the footer: why this person gets the letter. */
    static final String FOOTER_TEACHER = "Ви отримали цей лист, бо в розкладі ВТФК є ваші пари.";
    static final String FOOTER_ADMIN = "Ви отримали цей лист як диспетчер розкладу ВТФК.";
    static final String FOOTER_TEST = "Ви надіслали цей тестовий лист собі з налаштувань.";
    /** About the account's Telegram link, not about lessons: the teacher's reason would not fit. */
    static final String FOOTER_SECURITY = "Ви отримали цей лист, бо до вашого облікового запису в «Розклад ВТФК» "
            + "підключено Telegram. Попередження безпеки не вимикаються.";
    private static final String MUTUAL = "MUTUAL";
    private static final String INSTEAD = "Замість";
    private static final String REPLACE_DISCIPLINE = "REPLACE_DISCIPLINE";
    private static final int MAX_ERROR = 300;
    private static final Locale UK = Locale.forLanguageTag("uk");
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm");
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("dd.MM.yyyy");
    /** {@code java.lang.IllegalStateException: } at the start of an error text. */
    private static final Pattern JAVA_EXCEPTION = Pattern.compile(
            "^(?:[a-z_$][\\w$]*+\\.)++([A-Z][\\w$]*+(?<=Exception|Error))(?::\\s*+)?");
    /**
     * The leading emoji of an order row ({@code OrderTexts.plain}, the Telegram wording) and the tone it stands
     * for. A letter draws the tone as a coloured rule instead: emoji read as chat-bot output in a letter.
     */
    /** Prefix of a teacher's row a correction took out of the order (the same words as in Telegram). */
    static final String NO_LONGER = "Більше не діє: ";

    private static final List<Marker> ORDER_MARKERS = List.of(new Marker("🔁", Tone.CHANGE, "заміна — "),
            new Marker("👥", Tone.CHANGE, null), new Marker("❌", Tone.CANCEL, null),
            new Marker("🏁", Tone.CANCEL, null), new Marker("➕", Tone.ADD, null), new Marker("🚪", Tone.ROOM, null),
            new Marker("↩", Tone.INFO, null), new Marker("📌", Tone.NEUTRAL, null));
    /** Numbers from this size on are grouped by thousands («12 480»); four digits stay as they are («1240»). */
    private static final long GROUP_FROM = 10_000;

    private final MailLinks links;
    private final boolean telegram;

    public MailTexts(MailLinks links, EmailKinds kinds) {
        this.links = links;
        this.telegram = kinds.telegram();
    }

    /**
     * @param kind     the kind to write (a pending letter replaced by a newer one keeps its own kind)
     * @param leavesAt when the letter leaves at the earliest, on the domain's clock like the deadlines it names
     */
    public MailContent compose(EmailKind kind, MailModel model, Instant leavesAt) {
        String settings = links.settings(settingsPage(kind, model));
        return switch (model) {
            case SubstitutionMail mail -> substitution(kind, mail, settings, leavesAt);
            case GenerationMail mail -> generation(mail, settings);
            case AdminSubstitutionMail mail -> adminSubstitution(kind, mail, settings);
            case AbsenceMail mail -> kind == EmailKind.ABSENCE_CANCELLED ? absenceCancelled(mail, settings)
                    : absence(mail, settings);
            case UnreachableMail mail -> kind == EmailKind.TEACHER_NO_EMAIL ? noEmail(mail, settings)
                    : unreachable(mail, settings);
            case OrderMail mail -> order(mail, settings);
            case RelinkedMail mail -> relinked(mail, settings);
            case TestMail ignored -> new MailContent("Тестовий лист від «Розклад ВТФК»",
                    "Листи з розкладу доходять на цю адресу.", Tone.NEUTRAL, "Перевірка", "Листи доходять",
                    "Раз ви його бачите, листи з розкладу приходять на цю адресу.",
                    null, null, List.of(), null, List.of(), List.of(), null, List.of(), FOOTER_TEST, settings);
        };
    }

    /** The settings page in the footer: the dispatcher's for his letters and for a test letter sent from there. */
    static EmailAudience settingsPage(EmailKind kind, MailModel model) {
        boolean dispatcher = kind.audience() == EmailAudience.ADMIN
                || model instanceof TestMail test && test.dispatcher();
        return dispatcher ? EmailAudience.ADMIN : EmailAudience.TEACHER;
    }

    // ---- teacher: substitutions -------------------------------------------------------------------------------

    /** The title says what happened, the lead which lesson, the card the facts a teacher looks for. */
    private MailContent substitution(EmailKind kind, SubstitutionMail mail, String settings, Instant leavesAt) {
        String about = lessonSummary(mail.date(), mail.pair(), mail.pairTo(), mail.groupCode());
        ChangeNoun noun = ChangeNoun.of(mail.changeKind());
        String what = noun.accusative();
        Link view = new Link("Переглянути " + what, links.cabinet(mail.changeId()));
        Link answer = new Link("Відповісти в кабінеті", links.cabinet(mail.changeId()));
        // the card is the lesson's record: every letter about it shows the same facts, «Замість» included
        List<Detail> facts = facts(mail);
        return switch (kind) {
            case SUBSTITUTION_NOTICE -> new MailContent("Вам поставили " + what + ": " + about, preheader(mail),
                    Tone.CHANGE, UaDates.capitalize(noun.fresh()), "Вам поставили " + what, noticeLead(mail),
                    ticket(mail, Tone.CHANGE, facts, false), null, List.of(), null, List.of(),
                    List.of(noticeHint()), view, List.of(), FOOTER_TEACHER, settings);
            case SUBSTITUTION_REQUEST -> {
                String subject = mail.deadline() == null ? "Підтвердіть " + what + ": " + about
                        : "Підтвердіть " + what + " до " + deadlineShort(mail.deadline(), mail.date()) + " — " + about;
                String preheader = mail.deadline() == null ? preheader(mail)
                        : "Відповісти треба до " + deadlineLong(mail.deadline());
                yield new MailContent(subject, preheader, Tone.CHANGE, answerBadge(mail),
                        "Чи зможете взяти " + what + "?", requestLead(mail),
                        ticket(mail, Tone.CHANGE, withDeadline(facts, mail.deadline()), false), null, List.of(), null,
                        List.of(), List.of(requestHint()), answer, List.of(), FOOTER_TEACHER,
                        settings);
            }
            case SUBSTITUTION_CHANGED -> {
                boolean known = mail.whatChanged() != null && !mail.whatChanged().isBlank();
                String changed = known ? mail.whatChanged().strip() : "Змінилися деталі " + noun.genitive();
                String hint;
                List<Detail> shown = markChanged(facts, mail.whatChanged());
                if (mail.notice()) {
                    hint = noticeHint();
                } else if (mail.confirmed()) {
                    hint = UaDates.capitalize(noun.alreadyConfirmed()) + CONFIRMED_HINT;
                } else {
                    hint = requestHint();
                    shown = withDeadline(shown, mail.deadline());
                }
                String title = noun.accusativeTitle() + " змінено";
                yield new MailContent(title + ": " + about, changed, Tone.INFO, title, changed,
                        null, ticket(mail, Tone.INFO, shown, false), null, List.of(), null, List.of(), List.of(hint),
                        view, List.of(), FOOTER_TEACHER, settings);
            }
            case SUBSTITUTION_CANCELLED -> {
                boolean several = Pairs.several(mail.pair(), mail.pairTo());
                String lessons = several ? "ці пари" : "цю пару";
                String title = noun.accusativeTitle()
                        + (mail.reassigned() ? " передано іншому викладачу" : " скасовано");
                String lead = mail.reassigned() ? UaDates.capitalize(lessons) + " поведе інший викладач, вам "
                        + (several ? "їх" : "її") + " вести не потрібно."
                        // not who cancelled it: the dispatcher, or the absent teacher who came back
                        : UaDates.capitalize(lessons) + " вести не потрібно.";
                Tone tone = mail.reassigned() ? Tone.NEUTRAL : Tone.CANCEL;
                yield new MailContent(title + ": " + about, UaDates.capitalize(lessons) + " вести не потрібно.", tone,
                        mail.reassigned() ? "Передано" : "Скасовано", title, lead,
                        ticket(mail, Tone.NEUTRAL, facts, true), null, List.of(), null, List.of(), List.of(), null,
                        List.of(new Link("Відкрити кабінет", links.cabinet())), FOOTER_TEACHER, settings);
            }
            case SUBSTITUTION_REMINDER -> {
                // the dispatcher may ask again before the deadline: then there is still time, and the letter says so
                boolean over = mail.deadline() != null && !mail.deadline().isAfter(leavesAt);
                Tone tone = over ? Tone.CANCEL : Tone.CHANGE;
                String preheader = mail.deadline() == null ? "Ви ще не відповіли на прохання про " + what + "."
                        : (over ? "Строк відповіді минув " : "Відповісти треба до ") + deadlineLong(mail.deadline());
                String lead = "Диспетчер чекає відповіді, щоб знати, чи шукати іншого викладача.";
                // set only when the reminder replaced a letter about a change that had not left
                List<Detail> shown = markChanged(facts, mail.whatChanged());
                yield new MailContent("Нагадування про " + what + ": " + about, preheader, tone,
                        over ? "Строк минув" : answerBadge(mail), "Ви ще не відповіли про " + what, lead,
                        ticket(mail, tone, withDeadline(shown, mail.deadline()), false), mail.whatChanged(),
                        List.of(), null, List.of(), List.of("Підтвердьте або відмовтеся в кабінеті"
                        + (telegram ? " або в Telegram" : "") + "."), answer, List.of(), FOOTER_TEACHER, settings);
            }
            default -> throw new IllegalArgumentException(kind + " is not a substitution letter");
        };
    }

    private static String answerBadge(SubstitutionMail mail) {
        return mail.deadline() == null ? "Потрібна відповідь"
                : "Відповісти до " + deadlineShort(mail.deadline(), mail.date());
    }

    private String noticeHint() {
        return telegram ? NOTICE_HINT : NOTICE_HINT_CABINET;
    }

    private String requestHint() {
        return telegram ? REQUEST_HINT : REQUEST_HINT_CABINET;
    }

    /**
     * Only what neither the title nor the card says: that the teacher brings their own discipline to the pair
     * (the card's «Замість» names the one it replaces). Null for an ordinary substitution.
     */
    private static String noticeLead(SubstitutionMail mail) {
        return replacesDiscipline(mail) ? "На цій парі ви ведете свою дисципліну." : null;
    }

    /** As {@link #noticeLead}: «На цій парі потрібна ваша дисципліна.», null for an ordinary substitution. */
    private static String requestLead(SubstitutionMail mail) {
        return replacesDiscipline(mail) ? "На цій парі потрібна ваша дисципліна." : null;
    }

    /**
     * The facts a changed letter is about, marked so the card draws them in the tone. {@code whatChanged} is
     * {@code SubstitutionTexts.changeSummary}: «Нова аудиторія: 214 (була 6)», «Змінено: групу, дисципліну».
     * The date and the pair are in the card's head, so they have no fact to mark.
     */
    static List<Detail> markChanged(List<Detail> facts, String whatChanged) {
        if (!notBlank(whatChanged)) {
            return facts;
        }
        String text = whatChanged.toLowerCase(UK);
        return facts.stream().map(fact -> switch (fact.label()) {
            case "Аудиторія" -> text.contains("аудиторі") ? fact.asChanged() : fact;
            case "Група" -> text.contains("групу") ? fact.asChanged() : fact;
            case "Дисципліна" -> text.contains("дисципліну") ? fact.asChanged() : fact;
            default -> fact;
        }).toList();
    }

    private static boolean replacesDiscipline(SubstitutionMail mail) {
        return REPLACE_DISCIPLINE.equals(mail.changeKind()) && notBlank(mail.originalDisciplineName());
    }

    /**
     * The lesson card: the pair big, the time as the headline and the date under it (the date is the headline
     * when the time is unknown), the day track, then the facts.
     */
    private static Ticket ticket(SubstitutionMail mail, Tone tone, List<Detail> facts, boolean obsolete) {
        String date = UaDates.capitalize(UaDates.weekdayDayMonth(mail.date()));
        String time = UaDates.timeRange(mail.startsAt(), mail.endsAt());
        return new Ticket(tone, Pairs.range(mail.pair(), mail.pairTo()), time.isEmpty() ? date : time,
                time.isEmpty() ? null : date, mail.pair(), mail.pairTo(), facts, obsolete);
    }

    /**
     * The facts of a substitution, always in one order: Група, Аудиторія, Дисципліна, Замість (group and room
     * first: that is what a teacher looks for). The date, the pair and the time are in the card's head.
     */
    static List<Detail> facts(SubstitutionMail mail) {
        List<Detail> details = new ArrayList<>();
        if (notBlank(mail.groupCode())) {
            details.add(new Detail("Група", mail.groupCode()
                    + (mail.subgroup() > 0 ? " (" + mail.subgroup() + " підгрупа)" : "")));
        }
        if (notBlank(mail.roomName())) {
            details.add(new Detail("Аудиторія", mail.roomName()));
        }
        if (notBlank(mail.disciplineName())) {
            details.add(new Detail("Дисципліна", mail.disciplineName()));
        }
        if (replacesDiscipline(mail)) {
            StringBuilder instead = new StringBuilder("«").append(mail.originalDisciplineName()).append('»');
            if (notBlank(mail.originalTeacherName())) {
                instead.append(" (").append(mail.originalTeacherName()).append(')');
            }
            if (MUTUAL.equals(mail.reasonCode())) {
                instead.append(" — взаємна заміна");
            }
            details.add(new Detail(INSTEAD, instead.toString()));
        } else if (notBlank(mail.originalTeacherName())) {
            details.add(new Detail(INSTEAD, mail.originalTeacherName()));
        }
        return details;
    }

    private static List<Detail> withDeadline(List<Detail> details, Instant deadline) {
        if (deadline == null) {
            return details;
        }
        List<Detail> result = new ArrayList<>(details);
        result.add(new Detail("Відповісти до", deadlineLong(deadline)));
        return result;
    }

    /** «11:00–12:00, Комп’ютерні мережі, ауд. 214»: what the subject does not say; parts the event lacks are left out. */
    private static String preheader(SubstitutionMail mail) {
        List<String> parts = new ArrayList<>();
        String time = UaDates.timeRange(mail.startsAt(), mail.endsAt());
        if (!time.isEmpty()) {
            parts.add(time);
        }
        if (notBlank(mail.disciplineName())) {
            parts.add(mail.disciplineName());
        }
        if (notBlank(mail.roomName())) {
            parts.add("ауд. " + mail.roomName());
        }
        return parts.isEmpty() ? lessonSummary(mail.date(), mail.pair(), mail.pairTo(), mail.groupCode())
                : String.join(", ", parts);
    }

    // ---- dispatchers -------------------------------------------------------------------------------------------

    /**
     * A finished generation. Hard violations are clashes (a teacher, a group or a room twice at once, a room of
     * the wrong type…): a timetable with them is «готово з конфліктами», as in the web panel, and is not to be
     * applied as it is. A job the dispatcher stopped keeps its best timetable when it had one.
     */
    private MailContent generation(GenerationMail mail, String settings) {
        boolean stopped = "CANCELLED".equals(mail.status());
        if ("FAILED".equals(mail.status())) {
            String reason = failureReason(mail.error());
            String callout = reason == null ? null : "Причина: " + reason;
            return new MailContent("Генерація розкладу не вдалася", callout == null ? "Генератор не зміг скласти розклад."
                    : callout, Tone.CANCEL, "Помилка", "Генерація не вдалася", "Генератор не зміг скласти розклад.",
                    null, callout, List.of(), null, List.of(), List.of("Перевірте дані й запустіть генерацію ще раз."),
                    new Link("Відкрити генератор", links.adminGeneration(mail.jobId())), List.of(), FOOTER_ADMIN,
                    settings);
        }
        if (stopped && !mail.keptBest()) {
            String sentence = "Генерацію зупинили до того, як з’явився повний розклад, тож зберігати нічого.";
            return new MailContent("Генерацію розкладу скасовано", sentence, Tone.NEUTRAL, "Зупинено",
                    "Генерацію зупинено, розклад не збережено", sentence, null, null, List.of(), null, List.of(),
                    List.of(), new Link("Відкрити генератор", links.adminGeneration(mail.jobId())), List.of(),
                    FOOTER_ADMIN, settings);
        }
        boolean conflicts = mail.hardScore() > 0;
        String hard = number(mail.hardScore()) + " " + Plurals.of(mail.hardScore(), "жорстке порушення", "жорсткі порушення",
                "жорстких порушень");
        String subject;
        String title;
        String badge;
        Tone tone;
        List<String> lead = new ArrayList<>();
        List<String> outro = new ArrayList<>();
        String conflictsSentence = "Лишилося " + hard + ", тому публікувати розклад як є не можна.";
        if (stopped) {
            title = "Генерацію зупинено";
            badge = "Зупинено";
            tone = Tone.NEUTRAL;
            subject = conflicts ? "Генерацію зупинено: у збереженому розкладі " + hard
                    : "Генерацію зупинено: найкращий розклад збережено, штраф " + number(mail.softScore());
            lead.add("Генерацію зупинили вручну. Найкращий знайдений розклад збережено.");
            if (conflicts) {
                lead.add(conflictsSentence);
            }
        } else {
            title = conflicts ? "Розклад згенеровано з конфліктами" : "Розклад згенеровано без конфліктів";
            badge = conflicts ? "Є конфлікти" : "Без конфліктів";
            tone = conflicts ? Tone.CANCEL : Tone.ADD;
            subject = conflicts ? "Розклад згенеровано з конфліктами: " + hard
                    : "Розклад згенеровано без конфліктів, штраф " + number(mail.softScore());
            if (conflicts) {
                lead.add(conflictsSentence);
            }
            // why it stopped is a side note: it goes under the numbers, not above them
            String why = stopSentence(mail.stopReason());
            if (why != null) {
                outro.add(why);
            }
        }
        String review = conflicts ? REVIEW_CONFLICTS : REVIEW_RESULT;
        outro.add(review);
        List<Stat> stats = List.of(
                new Stat(number(mail.hardScore()), "Жорсткі порушення", conflicts ? Tone.CANCEL : Tone.ADD),
                new Stat(number(mail.softScore()), "Штраф м’яких обмежень", null));
        List<Row> penalties = mail.penalties().stream()
                .map(penalty -> new Row(penalty.constraint(), penalty.count() + " "
                        + Plurals.of(penalty.count(), "випадок", "випадки", "випадків"), null))
                .toList();
        return new MailContent(subject, stopped ? lead.getFirst() : review, tone, badge, title,
                lead.isEmpty() ? null : String.join(" ", lead), null, null, stats,
                penalties.isEmpty() ? null : TOP_PENALTIES, penalties, outro,
                new Link("Відкрити результат", links.adminGeneration(mail.jobId())), List.of(), FOOTER_ADMIN,
                settings);
    }

    /** Why a job with a timetable stopped, as the web panel says it; null when unknown or not worth saying. */
    private static String stopSentence(String stopReason) {
        if (stopReason == null) {
            return null;
        }
        return switch (stopReason) {
            case "NO_IMPROVEMENT" -> "Генерація зупинилась сама: розклад перестав покращуватися.";
            case "SAFETY_CAP" -> "Генерація дійшла до ліміту часу сервера, розклад ще міг покращитися.";
            case "TIME_LIMIT" -> "Генерація зупинилась на заданому ліміті часу.";
            default -> null;
        };
    }

    /** The error without a leading Java class name («java.lang.IllegalStateException: »), capped. */
    static String failureReason(String error) {
        if (!notBlank(error)) {
            return null;
        }
        String text = error.strip();
        Matcher exception = JAVA_EXCEPTION.matcher(text);
        if (exception.find()) {
            text = text.substring(exception.end()).strip();
            if (text.isEmpty()) {
                return "внутрішня помилка генератора (" + exception.group(1) + ").";
            }
        }
        return truncate(text, MAX_ERROR);
    }

    private MailContent adminSubstitution(EmailKind kind, AdminSubstitutionMail mail, String settings) {
        boolean named = notBlank(mail.teacherName());
        String teacher = named ? mail.teacherName() : "Викладач";
        String about = teacher + adminLesson(mail);
        Link open = new Link("Відкрити заміни", links.adminChanges(mail.date()));
        ChangeNoun noun = ChangeNoun.of(mail.changeKind());
        String what = noun.accusative();
        return switch (kind) {
            case SUBSTITUTION_DECLINED -> new MailContent("Відмова від " + noun.genitive() + ": " + about,
                    cannotTake(teacher, mail) + ".", Tone.CANCEL, "Відмова", teacher + " не може взяти " + what,
                    null, adminTicket(mail, Tone.CANCEL),
                    null, List.of(), null, List.of(), List.of(),
                    new Link("Обрати інший варіант", links.adminChanges(mail.date())), List.of(), FOOTER_ADMIN,
                    settings);
            case SUBSTITUTION_OBJECTION -> new MailContent("Потрібне виправлення розпорядження: " + about,
                    cannotTake(teacher, mail) + ", а " + noun.already() + " в опублікованому розпорядженні.",
                    Tone.CHANGE, "Потрібне виправлення", teacher + " не може взяти " + what + " з розпорядження",
                    UaDates.capitalize(noun.already()) + " в опублікованому розпорядженні, тому потрібне виправлення.",
                    adminTicket(mail, Tone.CHANGE), null, List.of(), null, List.of(),
                    List.of("Відкрийте цю пару й натисніть «Змінити рішення»: нове рішення піде у виправлення."),
                    open, List.of(), FOOTER_ADMIN, settings);
            case REQUEST_OVERDUE -> {
                String preheader = "Немає відповіді від " + teacher
                        + (mail.deadline() == null ? " на прохання про " + what + "."
                        : " до " + deadlineLong(mail.deadline()) + ".");
                String lead = mail.deadline() == null ? "Відповіді на запит " + noun.genitive() + " досі немає."
                        : "Строк відповіді минув " + deadlineLong(mail.deadline()) + ".";
                yield new MailContent("Немає відповіді на запит " + noun.genitive() + ": " + about, preheader,
                        Tone.CHANGE, "Немає відповіді", teacher + " не відповідає про " + what, lead,
                        adminTicket(mail, Tone.CHANGE), null, List.of(), null, List.of(),
                        List.of("Підтвердіть " + what + " за викладача або оберіть інший варіант."), open, List.of(),
                        FOOTER_ADMIN, settings);
            }
            default -> throw new IllegalArgumentException(kind + " is not a dispatcher substitution letter");
        };
    }

    /**
     * The pair big, the date as the headline and «4КІ1 · Комп’ютерні мережі» under it, so the head is as tall as
     * the numeral and needs no facts below. The teacher is in the title, so the card does not repeat the name.
     */
    private static Ticket adminTicket(AdminSubstitutionMail mail, Tone tone) {
        List<String> lesson = new ArrayList<>();
        if (notBlank(mail.groupCode())) {
            lesson.add(mail.groupCode());
        }
        if (notBlank(mail.disciplineName())) {
            lesson.add(mail.disciplineName());
        }
        String headline = mail.date() == null ? "Дата невідома" : UaDates.capitalize(UaDates.weekdayDayMonth(mail.date()));
        return new Ticket(tone, mail.pair() == null ? null : Pairs.range(mail.pair(), mail.pairTo()), headline,
                lesson.isEmpty() ? null : String.join(" · ", lesson), null, List.of(), false);
    }

    /** «Непийвода М.В. не може взяти 2 пару 4КІ1 у понеділок, 19 жовтня». */
    private static String cannotTake(String teacher, AdminSubstitutionMail mail) {
        StringBuilder text = new StringBuilder(teacher).append(" не може взяти ")
                .append(mail.pair() == null ? "пару" : Pairs.accusative(mail.pair(), mail.pairTo()));
        if (notBlank(mail.groupCode())) {
            text.append(' ').append(mail.groupCode());
        }
        if (mail.date() != null) {
            text.append(" у ").append(UaDates.weekdayDayMonthAccusative(mail.date()));
        }
        return text.toString();
    }

    /** Never a reason: the model has none (it is private). */
    private MailContent absence(AbsenceMail mail, String settings) {
        String teacher = notBlank(mail.teacherName()) ? mail.teacherName() : "Викладач";
        String dates = UaDates.range(mail.dateFrom(), mail.dateTo());
        if (mail.withoutLessons()) {
            return new MailContent("Відсутність: " + teacher + ", " + dates,
                    UaDates.capitalize(mail.pairs()) + ", " + dates + ". За розкладом пар немає.", Tone.NEUTRAL,
                    "Відсутність", "Заміни поки не потрібні: " + teacher,
                    "За розкладом у цей час пар у викладача немає.", absenceTicket(mail, Tone.NEUTRAL),
                    null, List.of(), null, List.of(), List.of(),
                    new Link("Відкрити заміни", links.adminChanges(mail.dateFrom())), List.of(), FOOTER_ADMIN,
                    settings);
        }
        return new MailContent("Відсутність: " + teacher + ", " + dates,
                UaDates.capitalize(mail.pairs()) + ", " + dates + ". Потрібні заміни.", Tone.CHANGE, "Відсутність",
                "Потрібні заміни: " + teacher, null, absenceTicket(mail, Tone.CHANGE),
                null, List.of(), null, List.of(), List.of(),
                new Link("Підібрати заміни", links.adminChanges(mail.dateFrom())), List.of(), FOOTER_ADMIN, settings);
    }

    /** The teacher withdrew the absence: what happened to its changes and what is left to check. */
    private MailContent absenceCancelled(AbsenceMail mail, String settings) {
        String teacher = notBlank(mail.teacherName()) ? mail.teacherName() : "Викладач";
        String dates = UaDates.range(mail.dateFrom(), mail.dateTo());
        return new MailContent("Відсутність скасовано: " + teacher + ", " + dates,
                teacher + ", " + dates + ". Неопубліковані зміни скасовано.", Tone.NEUTRAL, "Скасовано",
                "Відсутність скасовано: " + teacher, "Викладач буде на своїх парах.",
                absenceTicket(mail, Tone.NEUTRAL), null, List.of(), null, List.of(),
                List.of(MAIL_ABSENCE_CHANGES, MAIL_ABSENCE_CHECK),
                new Link("Перевірити зміни", links.adminChanges(mail.dateFrom())), List.of(), FOOTER_ADMIN, settings);
    }

    /** The dates as the headline (the teacher is in the title), the pairs and where it came from as facts. */
    private static Ticket absenceTicket(AbsenceMail mail, Tone tone) {
        List<Detail> facts = new ArrayList<>();
        if (notBlank(mail.pairs())) {
            facts.add(new Detail("Пари", pairsValue(mail.pairs())));
        }
        if (notBlank(mail.source())) {
            facts.add(new Detail("Джерело", UaDates.capitalize(mail.source())));
        }
        return new Ticket(tone, null, UaDates.capitalize(UaDates.range(mail.dateFrom(), mail.dateTo())), null, null,
                facts, false);
    }

    /**
     * «пари 1, 2» → «1, 2» (the label already says «Пари»), «увесь день» → «Увесь день»; «3 пара» stays, since
     * «Пари: 3» would read as «three pairs».
     */
    static String pairsValue(String pairs) {
        String text = pairs.strip();
        return text.startsWith("пари ") ? text.substring("пари ".length()) : UaDates.capitalize(text);
    }

    private MailContent unreachable(UnreachableMail mail, String settings) {
        String teacher = notBlank(mail.teacherName()) ? mail.teacherName() : "Викладач";
        String about = teacher + ", " + weekdayShort(mail.date()) + ", " + UaDates.dayMonth(mail.date());
        String what = ChangeNoun.of(mail.changeKind()).accusative();
        String subject = mail.notice() ? "Повідомте про " + what + " самі: " + about
                : "Запит на " + what + " не надіслано: " + about;
        String sentence = mail.notice()
                ? "Telegram у викладача не підключено, тож повідомлення про " + what + " не надіслано."
                : "Telegram у викладача не підключено, тож запит на " + what + " не надіслано.";
        // the name goes into the title, as in the no-e-mail letter: the dispatcher must see whom to call
        return new MailContent(subject, sentence, Tone.CHANGE, "Telegram не підключено",
                mail.notice() ? teacher + " не отримає повідомлення про " + what
                        : teacher + " не отримає запиту на " + what, sentence,
                teacherTicket(mail.date(), List.of(), mail.lessons()), null, List.of(), null, List.of(),
                List.of(mail.notice() ? "Повідомте викладача самі, наприклад телефоном."
                        : "Підтвердьте " + what + " в панелі або зв’яжіться з викладачем."),
                new Link("Відкрити заміни", links.adminChanges(mail.date())), List.of(), FOOTER_ADMIN, settings);
    }

    /** Without the bot: the teacher has a change that waits for them, but no letter reaches them. */
    private MailContent noEmail(UnreachableMail mail, String settings) {
        if (!mail.teachers().isEmpty()) {
            return noEmails(mail, settings);
        }
        String teacher = notBlank(mail.teacherName()) ? mail.teacherName() : "Викладач";
        String about = teacher + ", " + weekdayShort(mail.date()) + ", " + UaDates.dayMonth(mail.date());
        String what = ChangeNoun.of(mail.changeKind()).accusative();
        String action = mail.notice() ? "Повідомте викладача самі, наприклад телефоном."
                : "Підтвердьте " + what + " в панелі або зв’яжіться з викладачем.";
        List<Detail> facts = notBlank(mail.reason())
                ? List.of(new Detail("Причина", UaDates.capitalize(mail.reason()))) : List.of();
        return new MailContent("Викладач не отримає листа: " + about,
                mail.notice() ? "Повідомте викладача самі."
                        : "Підтвердьте " + what + " за викладача або зв’яжіться з викладачем.",
                Tone.CHANGE, "Лист не дійде",
                mail.notice() ? teacher + " не дізнається про " + what + " з листа"
                        : teacher + " не отримає запиту на " + what,
                action, teacherTicket(mail.date(), facts, mail.lessons()), null, List.of(), null, List.of(),
                List.of(reachHint(mail.reason())),
                new Link("Відкрити заміни", links.adminChanges(mail.date())), List.of(), FOOTER_ADMIN, settings);
    }

    /** Several teachers of one date: a list of whom to phone, not a letter about each of them. */
    private MailContent noEmails(UnreachableMail mail, String settings) {
        List<String> reasons = mail.teachers().stream().map(UnreachableTeacher::reason).distinct().toList();
        // one reason for all of them is said once, in the card; different ones stay next to the names
        boolean sameReason = reasons.size() == 1;
        List<Detail> facts = sameReason && notBlank(reasons.getFirst())
                ? List.of(new Detail("Причина", UaDates.capitalize(reasons.getFirst()))) : List.of();
        List<Row> rows = mail.teachers().stream()
                .map(teacher -> new Row(MailContent.keepInitials(teacherOr(teacher.name())) + ": "
                        + String.join("; ", teacher.lessons())
                        + (sameReason || !notBlank(teacher.reason()) ? "" : " (" + teacher.reason() + ")"),
                        null, Tone.CHANGE))
                .toList();
        return new MailContent("Викладачі не отримають листів: " + several(mail.teachers()) + ", "
                + weekdayShort(mail.date()) + ", " + UaDates.dayMonth(mail.date()),
                mail.notice() ? "Повідомте викладачів самі."
                        : "Підтвердьте заміни за викладачів або зв’яжіться з викладачами.",
                Tone.CHANGE, "Листи не дійдуть",
                mail.notice() ? "Викладачі не дізнаються про заміни з листа"
                        : "Викладачі не отримають запитів на заміни",
                mail.notice() ? "Повідомте викладачів самі, наприклад телефоном."
                        : "Підтвердьте заміни в панелі або зв’яжіться з викладачами.",
                teacherTicket(mail.date(), facts, List.of()), null, List.of(), null, rows,
                reasons.stream().map(MailTexts::reachHintForSeveral).distinct().toList(),
                new Link("Відкрити заміни", links.adminChanges(mail.date())), List.of(), FOOTER_ADMIN, settings);
    }

    /** «Ткач Ж.М., Харченко О.А.»; more than three: the first two and how many more. */
    private static String several(List<UnreachableTeacher> teachers) {
        List<String> names = teachers.stream().map(teacher -> teacherOr(teacher.name())).toList();
        return names.size() <= 3 ? String.join(", ", names)
                : names.get(0) + ", " + names.get(1) + " і ще " + (names.size() - 2);
    }

    private static String teacherOr(String name) {
        return notBlank(name) ? name : "Викладач";
    }

    /**
     * The date as the headline (the teacher is in the title); the reason, then the lessons as facts inside the
     * card: «1 пара» on the left, «4ВЕ · Електротехніка» on the right.
     */
    private static Ticket teacherTicket(LocalDate date, List<Detail> facts, List<String> lessons) {
        List<Detail> all = new ArrayList<>(facts);
        lessons.stream().map(MailTexts::lessonFact).forEach(all::add);
        return new Ticket(Tone.CHANGE, null, UaDates.capitalize(UaDates.weekdayDayMonth(date)), null, null, all,
                false);
    }

    /** «2 пара · 4КІ1 · Дисципліна» ({@link UnreachableMail#lessons()}) as the fact «2 пара: 4КІ1 · Дисципліна». */
    static Detail lessonFact(String lesson) {
        String text = lesson == null ? "" : lesson.strip();
        int dot = text.indexOf(" · ");
        return dot > 0 ? new Detail(text.substring(0, dot), text.substring(dot + 3)) : new Detail("Пара", text);
    }

    /**
     * What helps letters reach the teacher, by the reason {@link MailReach} gave. The same letter goes to ADMIN and
     * DISPATCHER accounts, and only an ADMIN changes accounts and addresses in «Доступи», so the advice names who does.
     */
    private static String reachHint(String reason) {
        if (Obstacle.OPTED_OUT.text().equals(reason)) {
            return "У викладача такі листи вимкнено в налаштуваннях: попросіть увімкнути їх знову.";
        }
        if (Obstacle.NO_ACCOUNT.text().equals(reason)) {
            return "Щоб листи доходили, викладачеві потрібен обліковий запис. "
                    + "Доступ надає адміністратор у «Доступах».";
        }
        if (Obstacle.UNVERIFIED.text().equals(reason)) {
            return "Щоб листи доходили, попросіть викладача увійти через Google. Або корпоративну адресу "
                    + "в «Доступах» вкаже адміністратор.";
        }
        if (Obstacle.UNDELIVERED.text().equals(reason)) {
            return "Відповідь поштового сервера записано в журналі листів у «Сповіщеннях». "
                    + "Перевірте адресу викладача в «Доступах»: виправити її може адміністратор.";
        }
        return "Корпоративну адресу викладачеві додає адміністратор у «Доступах»: тоді листи доходитимуть.";
    }

    private static String reachHintForSeveral(String reason) {
        if (Obstacle.OPTED_OUT.text().equals(reason)) {
            return "Кому такі листи вимкнено в налаштуваннях, попросіть увімкнути їх знову.";
        }
        if (Obstacle.UNVERIFIED.text().equals(reason)) {
            return "Кому адресу не підтверджено, попросіть увійти через Google. Або корпоративну адресу в «Доступах» "
                    + "вкаже адміністратор.";
        }
        if (Obstacle.NO_ADDRESS.text().equals(reason)) {
            return "У кого немає адреси, тим корпоративну додає адміністратор у «Доступах».";
        }
        return "Щоб листи доходили, викладачам потрібні облікові записи. "
                + "Доступ надає адміністратор у «Доступах».";
    }

    // ---- teacher: order, security -----------------------------------------------------------------------------

    private MailContent order(OrderMail mail, String settings) {
        String label = (mail.amendment() ? "Доповнення" : "Розпорядження")
                + (mail.number() == null ? "" : " №" + mail.number());
        if (mail.corrected()) {
            return correctedOrder(mail, label, settings);
        }
        String parity = notBlank(mail.parityLabel()) ? mail.parityLabel().toLowerCase(UK) : null;
        int count = mail.rows().size();
        String preheader = count + " " + Plurals.of(count, "рядок", "рядки", "рядків") + " для вас"
                + (parity == null ? "" : ", " + parity);
        // the week's parity rides in the badge («Розпорядження №35 · знаменник»): as a lead it read like a form label
        return new MailContent(label + " на " + UaDates.dayMonth(mail.date()) + ": ваші зміни", preheader, Tone.INFO,
                parity == null ? label : label + " · " + parity,
                "Ваші зміни на " + UaDates.weekdayDayMonthAccusative(mail.date()), null, null, null, List.of(),
                null, mail.rows().stream().map(MailTexts::orderRow).toList(), List.of(),
                new Link("Усі заміни на " + UaDates.dayMonth(mail.date()), links.changes(mail.date())),
                List.of(new Link("Розпорядження у PDF", links.orderPdf(mail.orderId()))), FOOTER_TEACHER, settings);
    }

    /**
     * A corrected order: the subject says «Виправлено», the rows are only the teacher's rows that are new, changed
     * or no longer hold (those start with «Більше не діє:» and read as cancelled).
     */
    private MailContent correctedOrder(OrderMail mail, String label, String settings) {
        String parity = notBlank(mail.parityLabel()) ? mail.parityLabel().toLowerCase(UK) : null;
        int count = mail.rows().size();
        String preheader = count + " " + Plurals.of(count, "рядок змінено", "рядки змінено", "рядків змінено")
                + " для вас" + (parity == null ? "" : ", " + parity);
        return new MailContent("Виправлено " + label.toLowerCase(UK) + " на " + UaDates.dayMonth(mail.date())
                + ": ваші зміни", preheader, Tone.CHANGE,
                (parity == null ? label : label + " · " + parity) + " · виправлено",
                "Розпорядження на " + UaDates.weekdayDayMonthAccusative(mail.date()) + " виправили. Що змінилося для вас:",
                null, null, null, List.of(), null, mail.rows().stream().map(MailTexts::orderRow).toList(), List.of(),
                new Link("Усі заміни на " + UaDates.dayMonth(mail.date()), links.changes(mail.date())),
                List.of(new Link("Виправлене розпорядження у PDF", links.orderPdf(mail.orderId()))), FOOTER_TEACHER,
                settings);
    }

    /**
     * An order row without its Telegram emoji; the emoji's meaning becomes the row's tone, and a word where the row
     * text alone does not say it («4КІ1, 2 пара: заміна — Комп’ютерні мережі…»), so colour is never the only sign.
     */
    static Row orderRow(String row) {
        String text = row == null ? "" : row.strip();
        if (text.startsWith(NO_LONGER)) {
            // рядок, який виправлення вилучило з розпорядження: читається як скасований, група й пара лишаються першими
            String inner = orderRow(text.substring(NO_LONGER.length())).text();
            int colon = inner.indexOf(": ");
            return new Row(colon > 0 ? inner.substring(0, colon + 2) + "більше не діє — " + inner.substring(colon + 2)
                    : "Більше не діє — " + inner, null, Tone.CANCEL);
        }
        for (Marker marker : ORDER_MARKERS) {
            if (text.startsWith(marker.emoji())) {
                String rest = text.substring(marker.emoji().length());
                if (rest.startsWith("️")) {
                    rest = rest.substring(1);
                }
                rest = rest.strip();
                int colon = rest.indexOf(": ");
                if (marker.word() != null && colon > 0) {
                    rest = rest.substring(0, colon + 2) + marker.word() + rest.substring(colon + 2);
                }
                return new Row(rest, null, marker.tone());
            }
        }
        return new Row(text, null, Tone.INFO);
    }

    private record Marker(String emoji, Tone tone, String word) {
    }

    private MailContent relinked(RelinkedMail mail, String settings) {
        String when;
        if (mail.at() == null) {
            when = "щойно";
        } else {
            LocalDateTime local = LocalDateTime.ofInstant(mail.at(), InfrastructureConfig.KYIV);
            when = local.format(DATE) + " о " + local.format(TIME);
        }
        String who = notBlank(mail.telegramAccount()) ? ", обліковий запис Telegram: " + mail.telegramAccount() : "";
        String lead = "Це сталося " + when + who + ". Прохання про заміни тепер надходять туди.";
        return new MailContent("Ваш Telegram у «Розклад ВТФК» підключено в іншому чаті",
                "Прохання про заміни тепер надходять в інший чат.", Tone.CANCEL, "Безпека",
                "Ваш Telegram підключили в іншому чаті", lead, null, null, List.of(), null, List.of(),
                List.of("Якщо це були не ви, підключіть Telegram знову в кабінеті й повідомте диспетчера."),
                new Link("Відкрити кабінет", links.cabinet()), List.of(), FOOTER_SECURITY, settings);
    }

    // ---- shared wording ---------------------------------------------------------------------------------------

    /** «пн, 16 листопада, 3 пара, 4КІ1». */
    static String lessonSummary(LocalDate date, int pair, Integer lastPair, String groupCode) {
        return weekdayShort(date) + ", " + UaDates.dayMonth(date) + ", " + Pairs.title(pair, lastPair)
                + (notBlank(groupCode) ? ", " + groupCode : "");
    }

    /** «, пн, 16 листопада, 3 пара, 4КІ1» after the teacher's name; parts the event lacks are left out. */
    private static String adminLesson(AdminSubstitutionMail mail) {
        StringBuilder text = new StringBuilder();
        if (mail.date() != null) {
            text.append(", ").append(weekdayShort(mail.date())).append(", ").append(UaDates.dayMonth(mail.date()));
        }
        if (mail.pair() != null) {
            text.append(", ").append(Pairs.title(mail.pair(), mail.pairTo()));
        }
        if (notBlank(mail.groupCode())) {
            text.append(", ").append(mail.groupCode());
        }
        return text.toString();
    }

    /** «пн». */
    static String weekdayShort(LocalDate date) {
        return UaDates.weekdayShort(date).toLowerCase(UK);
    }

    /** «пн, 16 листопада, 14:30» in Kyiv time. */
    static String deadlineLong(Instant deadline) {
        LocalDateTime local = LocalDateTime.ofInstant(deadline, InfrastructureConfig.KYIV);
        return weekdayShort(local.toLocalDate()) + ", " + UaDates.dayMonth(local.toLocalDate()) + ", "
                + local.toLocalTime().format(TIME);
    }

    /** «14:30» on the lesson's day, otherwise «15.11, 14:30». */
    static String deadlineShort(Instant deadline, LocalDate lessonDate) {
        LocalDateTime local = LocalDateTime.ofInstant(deadline, InfrastructureConfig.KYIV);
        String time = local.toLocalTime().format(TIME);
        return local.toLocalDate().equals(lessonDate) ? time : UaDates.shortDate(local.toLocalDate()) + ", " + time;
    }

    /**
     * Top penalties of a generation: by match count, at most five. The caller leaves out rewards and the rules the
     * run did not count (weight 0), see {@code AdminNotices.counted}.
     */
    public static List<Penalty> topPenalties(List<Penalty> all) {
        return all.stream()
                .filter(penalty -> penalty.count() > 0)
                .sorted((a, b) -> Integer.compare(b.count(), a.count()))
                .limit(5)
                .toList();
    }

    /** «12 480» with a narrow no-break space from five digits on; «1240» as it is. */
    static String number(long value) {
        if (Math.abs(value) < GROUP_FROM) {
            return Long.toString(value);
        }
        return String.format(Locale.ROOT, "%,d", value).replace(',', '\u202F');
    }

    private static String truncate(String text, int max) {
        return text.length() <= max ? text : text.substring(0, max - 1) + "…";
    }

    private static boolean notBlank(String text) {
        return text != null && !text.isBlank();
    }
}
