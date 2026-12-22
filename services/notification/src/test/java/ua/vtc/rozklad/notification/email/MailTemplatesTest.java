package ua.vtc.rozklad.notification.email;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.notification.config.MailConfig;
import ua.vtc.rozklad.notification.config.ServiceUrlsProperties;
import ua.vtc.rozklad.notification.email.MailModels.AbsenceMail;
import ua.vtc.rozklad.notification.email.MailModels.AdminSubstitutionMail;
import ua.vtc.rozklad.notification.email.MailModels.GenerationMail;
import ua.vtc.rozklad.notification.email.MailModels.OrderMail;
import ua.vtc.rozklad.notification.email.MailModels.Penalty;
import ua.vtc.rozklad.notification.email.MailModels.RelinkedMail;
import ua.vtc.rozklad.notification.email.MailModels.SubstitutionMail;
import ua.vtc.rozklad.notification.email.MailModels.TestMail;
import ua.vtc.rozklad.notification.email.MailModels.UnreachableMail;
import ua.vtc.rozklad.notification.email.MailModels.UnreachableTeacher;
import ua.vtc.rozklad.notification.email.MailReach.Obstacle;
import ua.vtc.rozklad.notification.email.MailTemplates.Rendered;

/** Wording, layout and escaping of every letter: subject, HTML and plain text, links. */
class MailTemplatesTest {

    private static final UUID CHANGE = UUID.fromString("6c1f0a52-3d4e-4f60-9a7b-8c9d0e1f2a01");
    private static final UUID JOB = UUID.fromString("0f9d8c1e-2a3b-4c5d-8e6f-7a8b9c0d1e2f");
    private static final LocalDate MONDAY = LocalDate.of(2026, 11, 16);
    /** 14:30 Kyiv on 16.11.2026. */
    private static final Instant DEADLINE = Instant.parse("2026-11-16T12:30:00Z");
    /** When the letters of these tests leave, unless a test says otherwise. */
    private static final Instant AFTER_DEADLINE = DEADLINE.plusSeconds(60);

    private static final MailLinks LINKS = new MailLinks(new ServiceUrlsProperties(URI.create("http://core"),
            URI.create("http://importer"), URI.create("https://rozklad.vtc.vn.ua/")));

    private final MailTexts texts = new MailTexts(LINKS, EmailKinds.withTelegram(true));
    /** The coursework: no bot, letters are the push channel. */
    private final MailTexts mailOnly = new MailTexts(LINKS, EmailKinds.withTelegram(false));
    private final MailTemplates templates = new MailTemplates(MailConfig.templateEngine());

    @Test
    void noticeToATeacherReadsLikeTheTelegramMessage() {
        Rendered letter = render(EmailKind.SUBSTITUTION_NOTICE, substitution("NOTIFY", "214", null));

        assertThat(letter.subject()).isEqualTo("Вам поставили заміну: пн, 16 листопада, 3 пара, 4КІ1");
        // no greeting and no lead that repeats the card: the title says what happened, the card the facts (group
        // and room first: that is what a teacher looks for; «Замість» last, in every letter about the lesson)
        assertThat(letter.text()).startsWith("Вам поставили заміну\n\n"
                        + "3 пара · 11:00–12:00\n"
                        + "Понеділок, 16 листопада\n"
                        + "Група: 4КІ1 (1 підгрупа)\n"
                        + "Аудиторія: 214\n"
                        + "Дисципліна: Комп’ютерні мережі\n"
                        + "Замість: Кренцін\u00A0М.Д.\n\n")
                .contains(MailTexts.NOTICE_HINT)
                .contains("Переглянути заміну: https://rozklad.vtc.vn.ua/me?change=" + CHANGE)
                .doesNotContain("Добрий день", "автоматично")
                .endsWith("--\n" + MailTexts.FOOTER_TEACHER + "\n"
                        + "Які листи приходять, можна змінити в налаштуваннях: https://rozklad.vtc.vn.ua/me/notifications\n"
                        + "Розклад ВТФК, Вінницький технічний фаховий коледж\n");
        assertThat(letter.html())
                .contains("<html lang=\"uk\"")
                .contains("href=\"https://rozklad.vtc.vn.ua/me?change=" + CHANGE + "\"")
                .contains(">Переглянути заміну</a>")
                .contains(">Нова заміна</span>")
                .contains(MailTexts.FOOTER_TEACHER)
                .contains("href=\"https://rozklad.vtc.vn.ua/me/notifications\"")
                // the one image is the college logo, sent inline; nothing is loaded from the web
                .contains("src=\"cid:" + MailTemplates.LOGO_CID + "\"").contains("alt=\"ВТФК\"")
                .doesNotContainPattern("src=\"https?:")
                .doesNotContain("http://", "Добрий день")
                // the MSO wrapper that keeps the card 600 px wide in Outlook survives Thymeleaf
                .contains("<!--[if mso]><table role=\"presentation\" width=\"600\"")
                .contains("<!--[if mso]></td></tr></table><![endif]-->")
                // Outlook for Windows takes only the first font of a stack: it gets Segoe UI instead of Times
                .contains("<!--[if mso]>\n<style>\n  body, table, td, th, div, p, h1, span, a { font-family: 'Segoe UI'");
        // without the original teacher the card has no «Замість»
        SubstitutionMail nobody = new SubstitutionMail(CHANGE, "NOTIFY", MONDAY, 3, null, null, "4КІ1", 0, "КМ", null,
                null, null, null, "214", null, null, false, false);
        assertThat(render(EmailKind.SUBSTITUTION_NOTICE, nobody).text())
                .startsWith("Вам поставили заміну\n\n3 пара · Понеділок, 16 листопада\n");
    }

    @Test
    void theLessonCardCarriesThePairTheToneAndTheDayTrack() {
        String html = render(EmailKind.SUBSTITUTION_NOTICE, substitution("NOTIFY", "214", null)).html();
        // amber is the site's «заміна»: the card's rule and the marked pair; dark text on amber (white is 3.5:1)
        assertThat(html).contains("border-left:4px solid #c4780b;")
                .containsPattern("background-color:#c4780b;border-radius:5px;font-family:[^\"]*?sans-serif;font-size:12px;"
                        + "line-height:22px;font-weight:700;color:#181e28;\">3</td>")
                .contains(">11:00–12:00</div>").contains(">Понеділок, 16 листопада</div>");
        // eight pairs a day, one of them marked
        assertThat(html.split("width=\"26\" height=\"22\"", -1)).hasSize(9);

        // a pair beyond the eighth has no track, the card still shows it
        SubstitutionMail late = new SubstitutionMail(CHANGE, "NOTIFY", MONDAY, 9, null, null, "4КІ1", 0, "КМ", null,
                null, null, null, "214", null, null, false, false);
        Rendered lateLetter = render(EmailKind.SUBSTITUTION_NOTICE, late);
        assertThat(lateLetter.html()).doesNotContain("width=\"26\" height=\"22\"");
        // no time: the date is the card's headline
        assertThat(lateLetter.text()).contains("9 пара · Понеділок, 16 листопада\nГрупа: 4КІ1\n");

        // a request waits for an answer (amber), a reminder is past its deadline (red), a change informs (blue)
        assertThat(render(EmailKind.SUBSTITUTION_REQUEST, substitution("CONFIRM", "214", null)).html())
                .contains(">Відповісти до 14:30</span>").contains("border-left:4px solid #c4780b;");
        assertThat(render(EmailKind.SUBSTITUTION_REMINDER, substitution("CONFIRM", "214", null)).html())
                .contains(">Строк минув</span>").contains("border-left:4px solid #d33b36;")
                .contains("color:#ffffff;\">3</td>")
                .contains(">Диспетчер чекає відповіді, щоб знати, чи шукати іншого викладача.</p>");
        assertThat(render(EmailKind.SUBSTITUTION_CHANGED, substitution("NOTIFY", "214", "Нова аудиторія: 214")).html())
                .contains(">Заміну змінено</span>").contains("border-left:4px solid #0a6bb0;");
    }

    /** «Нагадати» before the deadline: there is still time to answer, so nothing says that it is over. */
    @Test
    void aReminderBeforeTheDeadlineNamesItInsteadOfSayingItIsOver() {
        SubstitutionMail mail = substitution("CONFIRM", "214", null);
        Rendered early = render(EmailKind.SUBSTITUTION_REMINDER, mail, DEADLINE.minusSeconds(60));
        assertThat(early.subject()).isEqualTo("Нагадування про заміну: пн, 16 листопада, 3 пара, 4КІ1");
        assertThat(early.html()).contains(">Відповісти до 14:30</span>", ">Ви ще не\u00A0відповіли про заміну</h1>",
                        "<span>Відповісти треба до пн, 16 листопада, 14:30</span>", "border-left:4px solid #c4780b;")
                .doesNotContain("Строк минув", "Строк відповіді минув", "border-left:4px solid #d33b36;");

        Rendered late = render(EmailKind.SUBSTITUTION_REMINDER, mail, DEADLINE);
        assertThat(late.html()).contains(">Строк минув</span>",
                "<span>Строк відповіді минув пн, 16 листопада, 14:30</span>");

        SubstitutionMail open = new SubstitutionMail(CHANGE, "CONFIRM", MONDAY, 3, null, null, "4КІ1", 0, "КМ", null,
                null, null, null, "214", null, null, false, false);
        assertThat(render(EmailKind.SUBSTITUTION_REMINDER, open).html()).contains(">Потрібна відповідь</span>")
                .doesNotContain("Строк минув");
    }

    /** A change over several pairs: the range as the numeral, «пари» under it, every pair of it on the track. */
    @Test
    void theLessonCardOfSeveralPairsShowsTheRange() {
        SubstitutionMail mail = new SubstitutionMail(CHANGE, "NOTIFY", MONDAY, 3, LocalTime.of(11, 0),
                LocalTime.of(13, 10), "4КІ1", 0, "КМ", null, null, null, null, "214", null, null, false, false, 4,
                false);
        Rendered letter = render(EmailKind.SUBSTITUTION_NOTICE, mail);
        assertThat(letter.subject()).isEqualTo("Вам поставили заміну: пн, 16 листопада, 3–4 пари, 4КІ1");
        assertThat(letter.text()).startsWith("Вам поставили заміну\n\n3–4 пари · 11:00–13:10\n");
        assertThat(letter.html()).contains(">3–4</div>", ">пари</div>", "width=\"88\" style=\"width:88px;")
                .containsPattern("background-color:#c4780b;[^>]*>3</td>")
                .containsPattern("background-color:#c4780b;[^>]*>4</td>")
                .doesNotContainPattern("background-color:#c4780b;[^>]*>5</td>");
        assertThat(render(EmailKind.SUBSTITUTION_NOTICE, substitution("NOTIFY", "214", null)).html())
                .contains(">пара</div>", "width=\"64\" style=\"width:64px;").doesNotContain(">пари</div>");

        AdminSubstitutionMail declined = new AdminSubstitutionMail(CHANGE, "Непийвода М.В.", MONDAY, 3, "4КІ1", "КМ",
                null, 4, null);
        Rendered admin = render(EmailKind.SUBSTITUTION_DECLINED, declined);
        assertThat(admin.subject()).isEqualTo("Відмова від заміни: Непийвода М.В., пн, 16 листопада, 3–4 пари, 4КІ1");
        assertThat(admin.html()).contains("не може взяти 3–4 пари 4КІ1 у понеділок, 16 листопада.");
    }

    /** An additional pair and a block replace nobody, so no letter about them speaks of a «заміна». */
    @Test
    void lettersCallAnAdditionalPairAndABlockByTheirNames() {
        SubstitutionMail extra = ofKind("ADDITIONAL", 3);
        SubstitutionMail block = ofKind("BLOCK", 5);
        Rendered notice = render(EmailKind.SUBSTITUTION_NOTICE, extra);
        assertThat(notice.subject()).isEqualTo("Вам поставили додаткову пару: пн, 16 листопада, 3 пара, 4КІ1");
        assertThat(notice.text()).startsWith("Вам поставили додаткову пару\n").contains("Переглянути додаткову пару: ");
        assertThat(notice.html()).contains(">Нова додаткова пара</span>");
        Rendered blockNotice = render(EmailKind.SUBSTITUTION_NOTICE, block);
        assertThat(blockNotice.subject()).isEqualTo("Вам поставили блок пар: пн, 16 листопада, 3–5 пари, 4КІ1");
        assertThat(blockNotice.html()).contains(">Новий блок пар</span>");
        assertThat(render(EmailKind.SUBSTITUTION_REQUEST, extra).subject())
                .isEqualTo("Підтвердіть додаткову пару до 14:30 — пн, 16 листопада, 3 пара, 4КІ1");
        assertThat(render(EmailKind.SUBSTITUTION_REQUEST, block).text()).startsWith("Чи зможете взяти блок пар?\n");
        assertThat(render(EmailKind.SUBSTITUTION_REMINDER, extra).subject())
                .startsWith("Нагадування про додаткову пару: ");
        assertThat(render(EmailKind.SUBSTITUTION_REMINDER, block).text())
                .startsWith("Ви ще не\u00A0відповіли про блок пар\n");
        assertThat(render(EmailKind.SUBSTITUTION_CHANGED, block).subject()).startsWith("Блок пар змінено: ");
        assertThat(render(EmailKind.SUBSTITUTION_CHANGED, extra).text())
                .startsWith("Змінилися деталі додаткової пари\n");
        Rendered cancelled = render(EmailKind.SUBSTITUTION_CANCELLED, extra);
        assertThat(cancelled.subject()).startsWith("Додаткову пару скасовано: ");
        assertThat(cancelled.text()).startsWith("Додаткову пару скасовано\n\nЦю пару вести не\u00A0потрібно.\n");
        assertThat(render(EmailKind.SUBSTITUTION_CANCELLED, block).text())
                .startsWith("Блок пар скасовано\n\nЦі пари вести не\u00A0потрібно.\n");
        Rendered reassigned = render(EmailKind.SUBSTITUTION_CANCELLED, block.asReassigned());
        assertThat(reassigned.subject()).startsWith("Блок пар передано іншому викладачу: ");
        assertThat(reassigned.text()).contains("Ці пари поведе інший викладач, вам їх вести не\u00A0потрібно.");

        for (EmailKind kind : List.of(EmailKind.SUBSTITUTION_NOTICE, EmailKind.SUBSTITUTION_REQUEST,
                EmailKind.SUBSTITUTION_CHANGED, EmailKind.SUBSTITUTION_CANCELLED, EmailKind.SUBSTITUTION_REMINDER)) {
            for (SubstitutionMail mail : List.of(extra, block, confirmed(extra), confirmed(block))) {
                Rendered letter = render(kind, mail);
                assertThat(letter.subject() + letter.text() + letter.html()).as(kind + " " + mail.changeKind())
                        .doesNotContainIgnoringCase("замін");
            }
        }
    }

    /** The dispatcher phones the teacher about it, so one change is called by its name here too. */
    @Test
    void aWarningAboutOneChangeCallsItByItsKind() {
        for (EmailKind kind : List.of(EmailKind.TEACHER_UNREACHABLE, EmailKind.TEACHER_NO_EMAIL)) {
            for (boolean notice : List.of(true, false)) {
                assertThat(warning(kind, notice, "ADDITIONAL"))
                        .contains(notice ? "про додаткову пару" : "запиту на додаткову пару")
                        .doesNotContainPattern("[Зз]аміну");
                assertThat(warning(kind, notice, "BLOCK")).contains(notice ? "про блок пар" : "запиту на блок пар")
                        .doesNotContainPattern("[Зз]аміну");
                assertThat(warning(kind, notice, null)).contains("заміну");
            }
        }
        assertThat(warning(EmailKind.TEACHER_NO_EMAIL, true, "ADDITIONAL"))
                .contains("Кренцін\u00A0М.Д. не\u00A0дізнається про додаткову пару з листа");
    }

    private String warning(EmailKind kind, boolean notice, String changeKind) {
        Rendered letter = render(kind, new UnreachableMail(UUID.randomUUID(), "Кренцін М.Д.", MONDAY, notice,
                List.of("3 пара · 4КІ1 · КМ"), Obstacle.NO_ACCOUNT.text(), List.of(), changeKind));
        return letter.subject() + "\n" + letter.text() + letter.html();
    }

    private static SubstitutionMail ofKind(String kind, int lastPair) {
        return new SubstitutionMail(CHANGE, "CONFIRM", MONDAY, 3, LocalTime.of(11, 0), LocalTime.of(12, 0), "4КІ1", 0,
                "КМ", kind, null, null, null, "214", DEADLINE, null, false, false, lastPair, false);
    }

    private static SubstitutionMail confirmed(SubstitutionMail mail) {
        return new SubstitutionMail(mail.changeId(), mail.mode(), mail.date(), mail.pair(), mail.startsAt(),
                mail.endsAt(), mail.groupCode(), 0, mail.disciplineName(), mail.changeKind(), null, null, null,
                mail.roomName(), mail.deadline(), null, true, false, mail.pairTo(), true);
    }

    @Test
    void lettersNeverSayWhetherAReplyIsRead() {
        // MAIL_REPLY_TO may send a reply to the dispatchers' office: no letter may claim that nobody reads it
        List<Rendered> letters = List.of(
                render(EmailKind.SUBSTITUTION_NOTICE, substitution("NOTIFY", "214", null)),
                render(EmailKind.SUBSTITUTION_REQUEST, substitution("CONFIRM", "214", null)),
                render(EmailKind.SUBSTITUTION_CHANGED, substitution("CONFIRM", "214", "Нова аудиторія: 214 (була 6)")),
                render(EmailKind.SUBSTITUTION_REMINDER, substitution("CONFIRM", "214", null)),
                render(EmailKind.GENERATION_FINISHED, solved(0, 35)));
        assertThat(letters).allSatisfy(letter -> {
            assertThat(letter.text()).doesNotContain("ніхто не прочитає", "Відповідати на нього не потрібно")
                    .contains("Розклад ВТФК, Вінницький технічний фаховий коледж\n");
            assertThat(letter.html()).doesNotContain("ніхто не прочитає", "Відповідати на нього не потрібно");
        });
    }

    @Test
    void requestNamesTheDeadlineInKyivTime() {
        Rendered letter = render(EmailKind.SUBSTITUTION_REQUEST, substitution("CONFIRM", "214", null));

        assertThat(letter.subject()).isEqualTo("Підтвердіть заміну до 14:30 — пн, 16 листопада, 3 пара, 4КІ1");
        assertThat(letter.text()).startsWith("Чи зможете взяти заміну?\n\n3 пара · 11:00–12:00\n")
                .contains("Дисципліна: Комп’ютерні мережі\nЗамість: Кренцін\u00A0М.Д.\n"
                        + "Відповісти до: пн, 16 листопада, 14:30\n")
                .contains("Підтвердити чи відмовитися можна в кабінеті або в Telegram.")
                .contains("Відповісти в кабінеті: https://rozklad.vtc.vn.ua/me?change=" + CHANGE);
        assertThat(letter.html()).contains("<span>Відповісти треба до пн, 16 листопада, 14:30</span>");
        assertThat(render(EmailKind.SUBSTITUTION_REMINDER, substitution("CONFIRM", "214", null)).subject())
                .isEqualTo("Нагадування про заміну: пн, 16 листопада, 3 пара, 4КІ1");
    }

    @Test
    void changedLetterSaysWhatChangedFirst() {
        Rendered notice = render(EmailKind.SUBSTITUTION_CHANGED,
                substitution("NOTIFY", "214", "Нова аудиторія: 214 (була 6)"));
        assertThat(notice.subject()).isEqualTo("Заміну змінено: пн, 16 листопада, 3 пара, 4КІ1");
        // what changed is the headline, straight above the card; the card marks the changed fact bold with a word,
        // not in link blue: it is not a link
        assertThat(notice.text()).startsWith("Нова аудиторія: 214 (була 6)\n\n3 пара · 11:00–12:00\n")
                .contains("Аудиторія: 214 (змінено)\n");
        assertThat(notice.html()).contains("<span>Нова аудиторія: 214 (була 6)</span>")
                .containsPattern("class=\"t1\" valign=\"top\" style=\"[^\"]*font-weight:700;color:#181e28;\"><span>214</span>"
                        + "&#160;&#160;<span class=\"pill tone-info\" style=\"[^\"]*color:#0a6bb0;[^\"]*\">змінено</span></td>")
                .doesNotContain("class=\"lnk\" valign")
                .containsPattern("class=\"t1\" valign=\"top\" style=\"[^\"]*\">4КІ1 \\(1 підгрупа\\)</td>");
        assertThat(render(EmailKind.SUBSTITUTION_CHANGED, substitution("NOTIFY", "214", " ")).text())
                .startsWith("Змінилися деталі заміни\n");

        SubstitutionMail confirmed = new SubstitutionMail(CHANGE, "CONFIRM", MONDAY, 3, LocalTime.of(11, 0),
                LocalTime.of(12, 0), "4КІ1", 0, "КМ", null, null, null, null, "214", DEADLINE, "Змінено: пару", true,
                false);
        assertThat(render(EmailKind.SUBSTITUTION_CHANGED, confirmed).text())
                .contains("Заміна вже підтверджена, відповідати ще раз не треба.")
                .doesNotContain("Відповісти до");
    }

    @Test
    void cancellationMutesTheDetailsAndReassignmentSaysSo() {
        Rendered cancelled = render(EmailKind.SUBSTITUTION_CANCELLED, substitution("NOTIFY", "214", null));
        assertThat(cancelled.subject()).startsWith("Заміну скасовано: пн, 16 листопада");
        assertThat(cancelled.text()).startsWith("Заміну скасовано\n\nЦю пару вести не\u00A0потрібно.\n")
                // the absent teacher may have come back: the event does not say who cancelled it
                .doesNotContain("Диспетчер")
                .contains("Замість: Кренцін\u00A0М.Д.\n(більше не актуально)\n")
                .contains("Відкрити кабінет: https://rozklad.vtc.vn.ua/me\n");
        // grey struck text is hard to read on a phone: a grey card with plain-weight values and a muted time, the
        // badge says why; nothing is left to do, so the cabinet is a quiet link, not a button
        assertThat(cancelled.html()).doesNotContain("line-through", "bgcolor=\"#0a6bb0\"").contains(">Скасовано</span>")
                .contains("border-left:4px solid #9aa3ad;")
                .containsPattern("padding:12px 0 0;font-family:[^\"]*?sans-serif;font-size:15px;line-height:22px;color:#656b73;")
                .contains("font-size:22px;line-height:28px;font-weight:600;color:#656b73;")
                .contains(">Відкрити кабінет</a>");

        Rendered reassigned = render(EmailKind.SUBSTITUTION_CANCELLED,
                substitution("NOTIFY", "214", null).asReassigned());
        assertThat(reassigned.subject()).startsWith("Заміну передано іншому викладачу: ");
        assertThat(reassigned.text()).contains("Цю пару поведе інший викладач, вам її вести не\u00A0потрібно.");
        assertThat(reassigned.html()).contains(">Передано</span>");
    }

    @Test
    void replacingAnotherDisciplineKeepsTheUsualRowOrder() {
        SubstitutionMail mail = new SubstitutionMail(CHANGE, "NOTIFY", MONDAY, 3, null, null, "4КІ1", 0, "КМ",
                "REPLACE_DISCIPLINE", "СТП", "Кренцін М.Д.", "MUTUAL", "214", null, null, false, false);
        // the lead says only what the card does not: the teacher brings their own discipline
        assertThat(render(EmailKind.SUBSTITUTION_NOTICE, mail).text())
                .contains("На цій парі ви ведете свою дисципліну.\n")
                .contains("3 пара · Понеділок, 16 листопада\nГрупа: 4КІ1\nАудиторія: 214\nДисципліна: КМ\n"
                        + "Замість: «СТП» (Кренцін\u00A0М.Д.) — взаємна заміна\n\n");
        assertThat(render(EmailKind.SUBSTITUTION_CHANGED, mail).text())
                .contains("Аудиторія: 214\nДисципліна: КМ\nЗамість: «СТП» (Кренцін\u00A0М.Д.) — взаємна заміна\n");
        SubstitutionMail noRoom = new SubstitutionMail(CHANGE, "NOTIFY", MONDAY, 3, null, null, "4КІ1", 0, "КМ",
                "REPLACE_DISCIPLINE", "СТП", null, null, null, null, null, false, false);
        assertThat(render(EmailKind.SUBSTITUTION_CHANGED, noRoom).text())
                .contains("Дисципліна: КМ\nЗамість: «СТП»\n")
                .doesNotContain("Аудиторія");
        assertThat(render(EmailKind.SUBSTITUTION_REQUEST, noRoom).text())
                .contains("На цій парі потрібна ваша дисципліна.\n").contains("Замість: «СТП»\n");
    }

    @Test
    void everyValueIsEscapedInHtmlAndLeftAsIsInText() {
        SubstitutionMail hostile = new SubstitutionMail(CHANGE, "NOTIFY", MONDAY, 3, null, null,
                "4КІ1", 0, "<script>alert(1)</script> & \"Q\"", null, null, "O'Neil <b>", null, "<img src=x>", null,
                "<i>змінено</i>", false, false);
        Rendered letter = render(EmailKind.SUBSTITUTION_NOTICE, hostile);

        assertThat(letter.html()).doesNotContain("<script>", "<img src=x>", "<b>")
                .contains("&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;Q&quot;")
                .contains("&lt;img src=x&gt;")
                // the card carries the original teacher's name too
                .contains(">O&#39;Neil &lt;b&gt;</td>");
        assertThat(render(EmailKind.SUBSTITUTION_CHANGED, hostile).text()).contains("Замість: O'Neil <b>");
        // the headline of a changed letter and the dispatcher's card headline are data as well
        assertThat(render(EmailKind.SUBSTITUTION_CHANGED, hostile).html()).doesNotContain("<i>")
                .contains("&lt;i&gt;змінено&lt;/i&gt;</h1>");
        assertThat(render(EmailKind.SUBSTITUTION_DECLINED, new AdminSubstitutionMail(CHANGE, "<b>Ткач</b>", MONDAY,
                3, "4КІ1", "<script>x</script>", null)).html()).doesNotContain("<b>Ткач", "<script>x")
                .contains("&lt;b&gt;Ткач&lt;/b&gt; не\u00A0може взяти заміну</h1>");
        // order rows and lessons are rows of their own
        assertThat(render(EmailKind.ORDER_TEACHER, new OrderMail(UUID.randomUUID(), 1, false, MONDAY, null,
                List.of("🔁 <script>y</script>"))).html()).doesNotContain("<script>y").contains("&lt;script&gt;y");
        assertThat(letter.text()).contains("Дисципліна: <script>alert(1)</script> & \"Q\"")
                .contains("Замість: O'Neil <b>\n")
                .doesNotContain("&lt;", "&amp;");
    }

    @Test
    void noLetterGreetsOrSaysItWasSentByARobot() {
        // an account name is «Прізвище Ім’я По батькові» in the nominative, or «Адміністратор»: no use in a greeting;
        // the footer says why the person gets the letter instead
        assertThat(List.of(render(EmailKind.SUBSTITUTION_NOTICE, substitution("NOTIFY", "214", null)),
                render(EmailKind.GENERATION_FINISHED, solved(0, 1)), render(EmailKind.TEST, new TestMail(Instant.now(),
                        false)))).allSatisfy(letter -> assertThat(letter.text() + letter.html())
                .doesNotContain("Добрий день", "надіслала система", "автоматично."));
    }

    @Test
    void theFooterSaysWhyThePersonGetsTheLetter() {
        assertThat(render(EmailKind.SUBSTITUTION_NOTICE, substitution("NOTIFY", "214", null)).text())
                .contains("\n--\nВи отримали цей лист, бо в розкладі ВТФК є ваші пари.\n");
        assertThat(render(EmailKind.GENERATION_FINISHED, solved(0, 1)).text())
                .contains("\n--\nВи отримали цей лист як диспетчер розкладу ВТФК.\n");
        assertThat(render(EmailKind.TEST, new TestMail(Instant.now(), true)).text())
                .contains("\n--\nВи надіслали цей тестовий лист собі з налаштувань.\n");
        // a security notice is about the account's Telegram, not about lessons, and cannot be switched off
        assertThat(render(EmailKind.SECURITY_TELEGRAM_RELINKED, new RelinkedMail("Т", null, null)).text())
                .contains("\n--\nВи отримали цей лист, бо до вашого облікового запису в «Розклад ВТФК» підключено "
                        + "Telegram. Попередження безпеки не вимикаються.\n")
                .doesNotContain("є ваші пари");
    }

    @Test
    void thePreheaderIsPaddedSoThePreviewStopsThere() {
        String html = render(EmailKind.SUBSTITUTION_NOTICE, substitution("NOTIFY", "214", null)).html();
        // the preheader adds what the subject does not say: the time, the discipline, the room
        assertThat(html).contains("<span>11:00–12:00, Комп’ютерні мережі, ауд. 214</span>&#8204;&#160;&#8204;&#160;");
        int preheader = html.indexOf("Комп’ютерні мережі, ауд. 214");
        assertThat(html.indexOf("Вам поставили заміну</h1>")).isGreaterThan(html.indexOf("</div>", preheader));
    }

    @Test
    void subjectHasNoLineBreaks() {
        SubstitutionMail mail = new SubstitutionMail(CHANGE, "NOTIFY", MONDAY, 3, null, null, "4КІ1\r\nBcc: x@y.z",
                0, null, null, null, null, null, null, null, null, false, false);
        Rendered letter = render(EmailKind.SUBSTITUTION_NOTICE, mail);
        assertThat(letter.subject()).doesNotContain("\r", "\n").endsWith("4КІ1 Bcc: x@y.z");
    }

    @Test
    void solvedGenerationListsThePenaltiesUnderTheirHeading() {
        Rendered letter = render(EmailKind.GENERATION_FINISHED, new GenerationMail(JOB, "SOLVED", 0, 35,
                List.of(new Penalty("Вікна в групі", 12), new Penalty("Пари в суботу", 3), new Penalty("Одна пара", 1)),
                null, false, "NO_IMPROVEMENT"));

        assertThat(letter.subject()).isEqualTo("Розклад згенеровано без конфліктів, штраф 35");
        // the numbers come straight under the title; why the run stopped is a side note under them
        assertThat(letter.text()).startsWith("Розклад згенеровано без конфліктів\n\n"
                        + "Жорсткі порушення: 0\nШтраф м’яких обмежень: 35\n\n"
                        + "Найчастіші порушення:\n"
                        + "• Вікна в групі — 12 випадків\n• Пари в суботу — 3 випадки\n• Одна пара — 1 випадок\n\n"
                        + "Генерація зупинилась сама: розклад перестав покращуватися.\n"
                        + MailTexts.REVIEW_RESULT + "\n")
                .contains("Відкрити результат: https://rozklad.vtc.vn.ua/admin/generation?job=" + JOB)
                .endsWith("Які листи приходять, можна змінити в налаштуваннях: "
                        + "https://rozklad.vtc.vn.ua/admin/notifications\nРозклад ВТФК, Вінницький технічний фаховий коледж\n");
        // core has already saved the result as a draft: there is no separate «apply» step
        assertThat(MailTexts.REVIEW_RESULT).startsWith("Результат збережено як чернетку").doesNotContain("застос");
        // in HTML the scores come first (no hard violations: green), then the heading, then the counted rows
        String html = letter.html();
        int scores = html.indexOf("Штраф м’яких обмежень");
        int heading = html.indexOf(MailTexts.TOP_PENALTIES);
        int rows = html.indexOf("Вікна в групі");
        assertThat(scores).isPositive().isLessThan(heading);
        assertThat(heading).isLessThan(rows);
        assertThat(html).contains(">Без конфліктів</span>")
                .contains("color:#1d7339;font-variant-numeric:tabular-nums;\">0</div>")
                .contains(">12 випадків</td>");

        assertThat(render(EmailKind.GENERATION_FINISHED, solved(0, 0)).text()).doesNotContain(MailTexts.TOP_PENALTIES);
    }

    @Test
    void aTimetableWithHardViolationsIsReportedAsConflicts() {
        Rendered letter = render(EmailKind.GENERATION_FINISHED, new GenerationMail(JOB, "SOLVED", 2, 1240,
                List.of(new Penalty("Накладка викладача", 2)), null, false, "SAFETY_CAP"));

        assertThat(letter.subject()).isEqualTo("Розклад згенеровано з конфліктами: 2 жорсткі порушення");
        // one short sentence above the numbers; why the run stopped goes under them
        assertThat(letter.text()).startsWith("Розклад згенеровано з конфліктами\n\n"
                        + "Лишилося 2 жорсткі порушення, тому публікувати розклад як є не\u00A0можна.\n\n"
                        + "Жорсткі порушення: 2\nШтраф м’яких обмежень: 1240\n")
                .contains("Генерація дійшла до ліміту часу сервера, розклад ще міг покращитися.\n"
                        + MailTexts.REVIEW_CONFLICTS)
                .doesNotContain("Генератор склав розклад.", MailTexts.REVIEW_RESULT);
        // the conflict letter names the same publish step as the panel, not a non-existent «apply»
        assertThat(letter.text()).doesNotContain("застос");
        // hard violations are red, and the badge says so
        assertThat(letter.html()).contains(">Є конфлікти</span>")
                .contains("color:#ba2b28;font-variant-numeric:tabular-nums;\">2</div>");
        assertThat(MailTexts.REVIEW_CONFLICTS).contains("перед публікацією");
        assertThat(render(EmailKind.GENERATION_FINISHED, solved(1, 0)).subject())
                .isEqualTo("Розклад згенеровано з конфліктами: 1 жорстке порушення");
        // five digits and more are grouped by a narrow no-break space; four stay as they are
        assertThat(render(EmailKind.GENERATION_FINISHED, solved(0, 12480)).subject())
                .isEqualTo("Розклад згенеровано без конфліктів, штраф 12\u202F480");
        assertThat(MailTexts.number(1240)).isEqualTo("1240");
        assertThat(MailTexts.number(1_234_567)).isEqualTo("1\u202F234\u202F567");
    }

    @Test
    void aStoppedGenerationSaysWhetherItsBestTimetableWasKept() {
        Rendered kept = render(EmailKind.GENERATION_FINISHED, new GenerationMail(JOB, "CANCELLED", 0, 80,
                List.of(new Penalty("Вікна в групі", 4)), null, true, "STOPPED"));
        assertThat(kept.subject()).isEqualTo("Генерацію зупинено: найкращий розклад збережено, штраф 80");
        assertThat(kept.text()).contains("Генерацію зупинили вручну. Найкращий знайдений розклад збережено.")
                .contains("Жорсткі порушення: 0\nШтраф м’яких обмежень: 80\n")
                .contains("Найчастіші порушення:\n• Вікна в групі — 4 випадки\n")
                .contains(MailTexts.REVIEW_RESULT);

        Rendered keptWithConflicts = render(EmailKind.GENERATION_FINISHED,
                new GenerationMail(JOB, "CANCELLED", 3, 80, List.of(), null, true, "STOPPED"));
        assertThat(keptWithConflicts.subject()).isEqualTo("Генерацію зупинено: у збереженому розкладі 3 жорсткі порушення");
        assertThat(keptWithConflicts.text()).contains(MailTexts.REVIEW_CONFLICTS);

        Rendered nothing = render(EmailKind.GENERATION_FINISHED,
                new GenerationMail(JOB, "CANCELLED", 0, 0, List.of(), null, false, null));
        assertThat(nothing.subject()).isEqualTo("Генерацію розкладу скасовано");
        assertThat(nothing.text()).startsWith("Генерацію зупинено, розклад не\u00A0збережено\n")
                .contains("тож зберігати нічого").doesNotContain("Жорсткі порушення");
    }

    @Test
    void aFailedGenerationGivesTheReasonWithoutTheJavaClass() {
        Rendered failed = render(EmailKind.GENERATION_FINISHED, new GenerationMail(JOB, "FAILED", 0, 0, List.of(),
                "java.lang.IllegalStateException: No room of type LAB for 4КІ1", false, null));
        assertThat(failed.subject()).isEqualTo("Генерація розкладу не вдалася");
        assertThat(failed.text()).contains("Причина: No room of type LAB for 4КІ1\n").doesNotContain("java.lang")
                .contains("Відкрити генератор: ");
        assertThat(failed.html()).contains(">Помилка</span>").contains(">Причина: No room of type LAB for 4КІ1</td>");

        assertThat(MailTexts.failureReason("x".repeat(400))).isEqualTo("x".repeat(299) + "…");
        assertThat(MailTexts.failureReason("Розміщено 10 з 12 занять")).isEqualTo("Розміщено 10 з 12 занять");
        assertThat(MailTexts.failureReason("java.lang.OutOfMemoryError"))
                .isEqualTo("внутрішня помилка генератора (OutOfMemoryError).");
        assertThat(MailTexts.failureReason(" ")).isNull();
    }

    @Test
    void topPenaltiesAreTheFiveBiggestWithoutEmptyRows() {
        List<Penalty> all = List.of(new Penalty("a", 1), new Penalty("b", 9), new Penalty("c", 0),
                new Penalty("d", 5), new Penalty("e", 7), new Penalty("f", 3), new Penalty("g", 2));
        assertThat(MailTexts.topPenalties(all)).extracting(Penalty::constraint).containsExactly("b", "e", "d", "f", "g");
    }

    @Test
    void dispatcherLettersAboutSubstitutions() {
        AdminSubstitutionMail mail = new AdminSubstitutionMail(CHANGE, "Непийвода М.В.", MONDAY, 3, "4КІ1", "КМ",
                DEADLINE);
        assertThat(render(EmailKind.SUBSTITUTION_DECLINED, mail).subject())
                .isEqualTo("Відмова від заміни: Непийвода М.В., пн, 16 листопада, 3 пара, 4КІ1");
        Rendered declined = render(EmailKind.SUBSTITUTION_DECLINED, mail);
        // the name is in the title, so the card does not repeat it: the pair, the date and the lesson head it; the
        // surname keeps its initials and «не» its verb on one line (no-break spaces)
        assertThat(declined.text()).startsWith("Непийвода\u00A0М.В. не\u00A0може взяти заміну\n\n"
                        + "3 пара · Понеділок, 16 листопада\n4КІ1 · КМ\n\n")
                .doesNotContain("Група:", "Дисципліна:")
                .contains("Обрати інший варіант: https://rozklad.vtc.vn.ua/admin/changes?date=2026-11-16");
        assertThat(declined.html())
                .contains("<span>Непийвода М.В. не може взяти 3 пару 4КІ1 у понеділок, 16 листопада.</span>")
                .contains(">Відмова</span>")
                .contains("<td valign=\"top\" style=\"font-family");
        // a head of one line sits on the numeral's middle, so the card does not look unfinished
        assertThat(render(EmailKind.SUBSTITUTION_DECLINED, new AdminSubstitutionMail(CHANGE, "Т", MONDAY, 3, null,
                null, null)).html()).contains("<td valign=\"middle\" style=\"font-family");
        Rendered objection = render(EmailKind.SUBSTITUTION_OBJECTION, mail);
        assertThat(objection.text()).contains("Заміна вже в опублікованому розпорядженні, тому потрібне виправлення.")
                .contains("натисніть «Змінити рішення»: нове рішення піде у виправлення.");
        assertThat(objection.html()).contains("а заміна вже в опублікованому розпорядженні.</span>");
        // many teachers are women: nothing in a dispatcher letter assumes the gender
        Rendered overdue = render(EmailKind.REQUEST_OVERDUE, mail);
        assertThat(overdue.subject()).isEqualTo("Немає відповіді на запит заміни: Непийвода М.В., пн, 16 листопада, "
                + "3 пара, 4КІ1");
        assertThat(overdue.text()).startsWith("Непийвода\u00A0М.В. не\u00A0відповідає про заміну\n\n"
                        + "Строк відповіді минув пн, 16 листопада, 14:30.\n")
                .contains("Підтвердіть заміну за викладача або оберіть інший варіант.")
                .doesNotContain("відповів");
        assertThat(overdue.html())
                .contains("<span>Немає відповіді від Непийвода М.В. до пн, 16 листопада, 14:30.</span>");
        assertThat(render(EmailKind.SUBSTITUTION_DECLINED, new AdminSubstitutionMail(CHANGE, null, null, null, null,
                null, null)).subject()).isEqualTo("Відмова від заміни: Викладач");
        assertThat(render(EmailKind.SUBSTITUTION_DECLINED, new AdminSubstitutionMail(CHANGE, null, null, null, null,
                null, null)).text())
                .startsWith("Викладач не\u00A0може взяти заміну\n\nДата невідома\n")
                .doesNotContain("null");
    }

    @Test
    void anAbsenceWithoutLessonsAsksForNoSubstitutions() {
        Rendered free = render(EmailKind.ABSENCE_REPORTED, absenceTouching(0));

        assertThat(free.subject()).isEqualTo("Відсутність: Кренцін М.Д., понеділок, 16 листопада");
        assertThat(free.text()).startsWith("Заміни поки не\u00A0потрібні: Кренцін\u00A0М.Д.\n\n"
                        + "За розкладом у цей час пар у викладача немає.\n\n"
                        + "Понеділок, 16 листопада\nПари: Увесь день\nДжерело: Кабінет викладача\n")
                .contains("Відкрити заміни: https://rozklad.vtc.vn.ua/admin/changes?date=2026-11-16")
                .doesNotContain("Потрібні заміни", "Підібрати");
        assertThat(free.html())
                .contains("<span>Увесь день, понеділок, 16 листопада. За розкладом пар немає.</span>")
                .doesNotContain("Потрібні заміни", "Підібрати");
    }

    private static AbsenceMail absenceTouching(int lessons) {
        return new AbsenceMail(UUID.randomUUID(), "Кренцін М.Д.", MONDAY, MONDAY, "увесь день", "кабінет викладача",
                lessons);
    }

    @Test
    void absenceNeverCarriesAReasonAndUnreachableListsPairs() {
        Rendered absence = render(EmailKind.ABSENCE_REPORTED, new AbsenceMail(UUID.randomUUID(), "Кренцін М.Д.",
                MONDAY, MONDAY.plusDays(2), "увесь день", "Telegram-бот"));
        assertThat(absence.subject()).isEqualTo("Відсутність: Кренцін М.Д., 16–18 листопада");
        // the name is in the title and the dates head the card: nothing is said twice; values read as written text
        assertThat(absence.text()).startsWith("Потрібні заміни: Кренцін\u00A0М.Д.\n\n"
                        + "16–18 листопада\nПари: Увесь день\nДжерело: Telegram-бот\n")
                .contains("Підібрати заміни: https://rozklad.vtc.vn.ua/admin/changes?date=2026-11-16")
                .doesNotContain("Причина", "відсутній");
        assertThat(absence.html()).contains("<span>Увесь день, 16–18 листопада. Потрібні заміни.</span>");
        assertThat(render(EmailKind.ABSENCE_REPORTED, new AbsenceMail(UUID.randomUUID(), "Кренцін М.Д.", MONDAY,
                MONDAY, "пари 1, 2", "кабінет викладача")).text())
                .contains("Потрібні заміни: Кренцін\u00A0М.Д.\n\nПонеділок, 16 листопада\nПари: 1, 2\n");
        assertThat(render(EmailKind.ABSENCE_REPORTED, absenceTouching(3)).text())
                .startsWith("Потрібні заміни: Кренцін\u00A0М.Д.\n");

        Rendered withdrawn = render(EmailKind.ABSENCE_CANCELLED, new AbsenceMail(UUID.randomUUID(), "Кренцін М.Д.",
                MONDAY, MONDAY.plusDays(2), "пари 1, 2", "кабінет викладача"));
        assertThat(withdrawn.subject()).isEqualTo("Відсутність скасовано: Кренцін М.Д., 16–18 листопада");
        // the lead says what happened; what it means for the changes (a conditional) comes after the card
        assertThat(withdrawn.text()).startsWith("Відсутність скасовано: Кренцін\u00A0М.Д.\n\n"
                        + "Викладач буде на своїх парах.\n\n"
                        + "16–18 листопада\nПари: 1, 2\nДжерело: Кабінет викладача\n\n"
                        + MailTexts.MAIL_ABSENCE_CHANGES + "\n" + MailTexts.MAIL_ABSENCE_CHECK + "\n")
                .contains("Перевірити зміни: https://rozklad.vtc.vn.ua/admin/changes?date=2026-11-16")
                .doesNotContain("Причина");
        // the published changes stay: the letter keeps that conditional, as the cabinet notice does
        assertThat(MailTexts.MAIL_ABSENCE_CHANGES).contains("неопубліковані скасовано");
        assertThat(MailTexts.MAIL_ABSENCE_CHECK).startsWith("Якщо якісь із них уже є в опублікованому розпорядженні");
        Rendered unnamed = render(EmailKind.ABSENCE_CANCELLED, new AbsenceMail(UUID.randomUUID(), null,
                MONDAY, MONDAY, "увесь день", "кабінет викладача"));
        assertThat(unnamed.subject()).isEqualTo("Відсутність скасовано: Викладач, понеділок, 16 листопада");
        assertThat(unnamed.text()).startsWith("Відсутність скасовано: Викладач\n").doesNotContain("null");

        Rendered unreachable = render(EmailKind.TEACHER_UNREACHABLE, new UnreachableMail(UUID.randomUUID(),
                "Кренцін М.Д.", MONDAY, true, List.of("2 пара · 4КІ1 · КМ")));
        assertThat(unreachable.subject()).isEqualTo("Повідомте про заміну самі: Кренцін М.Д., пн, 16 листопада");
        // the title names the teacher, so the dispatcher sees whom to call without the subject; the lessons sit
        // inside the card, under the date: «2 пара» on the left, the rest on the right
        assertThat(unreachable.text()).startsWith("Кренцін\u00A0М.Д. не\u00A0отримає повідомлення про заміну\n\n"
                        + "Telegram у викладача не\u00A0підключено, тож повідомлення про заміну не\u00A0надіслано.\n\n"
                        + "Понеділок, 16 листопада\n2 пара: 4КІ1 · КМ\n\n"
                        + "Повідомте викладача самі, наприклад телефоном.\n")
                .doesNotContain("Пари:", "• ")
                .doesNotContain("підключив");
        assertThat(unreachable.html()).contains("Кренцін\u00A0М.Д. не\u00A0отримає повідомлення про заміну</h1>");
        Rendered unsent = render(EmailKind.TEACHER_UNREACHABLE, new UnreachableMail(UUID.randomUUID(), "Кренцін М.Д.",
                MONDAY, false, List.of()));
        assertThat(unsent.subject()).isEqualTo("Запит на заміну не надіслано: Кренцін М.Д., пн, 16 листопада");
        assertThat(unsent.text()).startsWith("Кренцін\u00A0М.Д. не\u00A0отримає запиту на заміну\n\n")
                .contains("Підтвердьте заміну в панелі або зв’яжіться з викладачем.");
        assertThat(unsent.html()).contains("Кренцін\u00A0М.Д. не\u00A0отримає запиту на заміну</h1>");
    }

    @Test
    void withoutTheBotLettersNeverMentionTelegram() {
        for (String mode : List.of("NOTIFY", "CONFIRM")) {
            for (EmailKind kind : List.of(EmailKind.SUBSTITUTION_NOTICE, EmailKind.SUBSTITUTION_REQUEST,
                    EmailKind.SUBSTITUTION_CHANGED, EmailKind.SUBSTITUTION_REMINDER)) {
                Rendered letter = templates.render(mailOnly.compose(kind, substitution(mode, "214", "аудиторія"), AFTER_DEADLINE));
                assertThat(letter.text()).as(kind + " " + mode).doesNotContain("Telegram");
            }
        }
        Rendered notice = templates.render(mailOnly.compose(EmailKind.SUBSTITUTION_NOTICE,
                substitution("NOTIFY", "214", null), AFTER_DEADLINE));
        assertThat(notice.text()).contains("Якщо не зможете, натисніть «Не можу» в кабінеті: диспетчер шукатиме "
                + "інший варіант.");
        Rendered request = templates.render(mailOnly.compose(EmailKind.SUBSTITUTION_REQUEST,
                substitution("CONFIRM", "214", null), AFTER_DEADLINE));
        assertThat(request.text()).contains("Підтвердити чи відмовитися можна в кабінеті.");
        assertThat(templates.render(mailOnly.compose(EmailKind.SUBSTITUTION_REMINDER,
                substitution("CONFIRM", "214", null), AFTER_DEADLINE)).text()).contains("Підтвердьте або відмовтеся в кабінеті.\n");
    }

    @Test
    void aTeacherWhomNoLetterReachesIsReportedWithTheReason() {
        Rendered notice = templates.render(mailOnly.compose(EmailKind.TEACHER_NO_EMAIL, new UnreachableMail(
                UUID.randomUUID(), "Кренцін М.Д.", MONDAY, true, List.of("2 пара · 4КІ1 · КМ"), "немає e-mail"), AFTER_DEADLINE));
        assertThat(notice.subject()).isEqualTo("Викладач не отримає листа: Кренцін М.Д., пн, 16 листопада");
        assertThat(notice.text()).startsWith("Кренцін\u00A0М.Д. не\u00A0дізнається про заміну з листа\n\n"
                        + "Повідомте викладача самі, наприклад телефоном.\n\n"
                        + "Понеділок, 16 листопада\nПричина: Немає e-mail\n2 пара: 4КІ1 · КМ\n")
                .contains("Корпоративну адресу викладачеві додає адміністратор у «Доступах»")
                .contains("https://rozklad.vtc.vn.ua/admin/notifications")
                .doesNotContain("Telegram", " він ");
        assertThat(notice.html()).contains(">Лист не дійде</span>");
        Rendered request = templates.render(mailOnly.compose(EmailKind.TEACHER_NO_EMAIL, new UnreachableMail(
                UUID.randomUUID(), "Кренцін М.Д.", MONDAY, false, List.of(), null), AFTER_DEADLINE));
        assertThat(request.text()).startsWith("Кренцін\u00A0М.Д. не\u00A0отримає запиту на заміну\n\n"
                        + "Підтвердьте заміну в панелі або зв’яжіться з викладачем.\n")
                .doesNotContain("Причина", "пара:");

        // the advice follows the reason: an address is not what is missing when letters are off or there is no account
        assertThat(noEmailText(Obstacle.OPTED_OUT.text())).contains("попросіть увімкнути їх знову")
                .doesNotContain("Корпоративну адресу");
        assertThat(noEmailText(Obstacle.NO_ACCOUNT.text()))
                .contains("викладачеві потрібен обліковий запис. Доступ надає адміністратор у «Доступах»")
                .doesNotContain("Корпоративну адресу");
        assertThat(noEmailText(Obstacle.UNVERIFIED.text())).contains("увійти через Google");
        // the advice never assumes the teacher's gender
        for (String reason : List.of(Obstacle.OPTED_OUT.text(), Obstacle.NO_ACCOUNT.text(), Obstacle.UNVERIFIED.text(),
                Obstacle.NO_ADDRESS.text())) {
            assertThat(noEmailText(reason)).as(reason).doesNotContain(" його ", " він ", " йому ");
        }
        // a dispatcher only reads «Доступи»: no letter tells him to change anything there
        for (Obstacle obstacle : Obstacle.values()) {
            String several = templates.render(mailOnly.compose(EmailKind.TEACHER_NO_EMAIL, UnreachableMail.ofSeveral(
                    MONDAY, true, List.of(new UnreachableTeacher("Ткач Ж.М.", obstacle.text(), List.of()),
                            new UnreachableTeacher("Харченко О.А.", obstacle.text(), List.of()))),
                    AFTER_DEADLINE)).text();
            assertThat(List.of(noEmailText(obstacle.text()), several)).as(obstacle.name()).allSatisfy(text ->
                    assertThat(text).doesNotContainIgnoringCase("надішліть", "надайте доступ", "вкажіть", "додайте")
                            .satisfiesAnyOf(advice -> assertThat(advice).doesNotContain("«Доступах»"),
                                    advice -> assertThat(advice).contains("адміністратор")));
        }
    }

    @Test
    void severalTeachersOfOneDateShareALetter() {
        Rendered same = templates.render(mailOnly.compose(EmailKind.TEACHER_NO_EMAIL, UnreachableMail.ofSeveral(MONDAY,
                true, List.of(
                        new UnreachableTeacher("Ткач Ж.М.", Obstacle.NO_ACCOUNT.text(),
                                List.of("1 пара · 4ВЕ · ОЕ", "3 пара · 4ОП1 · ЗУ")),
                        new UnreachableTeacher("Харченко О.А.", Obstacle.NO_ACCOUNT.text(),
                                List.of("2 пара · 3Ф · Ін.мова")))), AFTER_DEADLINE));
        assertThat(same.subject())
                .isEqualTo("Викладачі не отримають листів: Ткач Ж.М., Харченко О.А., пн, 16 листопада");
        // one reason is said once, the earliest lesson comes first, every teacher is a line to phone from
        assertThat(same.text()).startsWith("Викладачі не\u00A0дізнаються про заміни з листа\n\n"
                        + "Повідомте викладачів самі, наприклад телефоном.\n\n"
                        + "Понеділок, 16 листопада\nПричина: Немає облікового запису\n")
                .contains("• Ткач\u00A0Ж.М.: 1 пара · 4ВЕ · ОЕ; 3 пара · 4ОП1 · ЗУ\n"
                        + "• Харченко\u00A0О.А.: 2 пара · 3Ф · Ін.мова\n")
                .contains("викладачам потрібні облікові записи. Доступ надає адміністратор у «Доступах»")
                .doesNotContain("(немає", " їх самі", "Telegram");
        assertThat(same.html()).contains(">Листи не дійдуть</span>");

        Rendered mixed = templates.render(mailOnly.compose(EmailKind.TEACHER_NO_EMAIL, UnreachableMail.ofSeveral(MONDAY,
                false, List.of(
                        new UnreachableTeacher("Ткач Ж.М.", Obstacle.NO_ACCOUNT.text(), List.of("1 пара · 4ВЕ · ОЕ")),
                        new UnreachableTeacher("Харченко О.А.", Obstacle.OPTED_OUT.text(), List.of("2 пара · 3Ф")),
                        new UnreachableTeacher("Кренцін М.Д.", Obstacle.NO_ADDRESS.text(), List.of("3 пара · 4КІ1")),
                        new UnreachableTeacher("Охота Л.М.", Obstacle.UNVERIFIED.text(), List.of("4 пара · 2М")))),
                AFTER_DEADLINE));
        assertThat(mixed.subject())
                .isEqualTo("Викладачі не отримають листів: Ткач Ж.М., Харченко О.А. і ще 2, пн, 16 листопада");
        assertThat(mixed.text()).startsWith("Викладачі не\u00A0отримають запитів на заміни\n\n"
                        + "Підтвердьте заміни в панелі або зв’яжіться з викладачами.\n")
                .contains("• Ткач\u00A0Ж.М.: 1 пара · 4ВЕ · ОЕ (немає облікового запису)\n")
                .contains("• Харченко\u00A0О.А.: 2 пара · 3Ф (листи вимкнено)\n")
                .contains("попросіть увімкнути їх знову", "увійти через Google", "У кого немає адреси",
                        "викладачам потрібні облікові записи")
                .doesNotContain("Причина:");
    }

    private String noEmailText(String reason) {
        return templates.render(mailOnly.compose(EmailKind.TEACHER_NO_EMAIL, new UnreachableMail(UUID.randomUUID(),
                "Кренцін М.Д.", MONDAY, true, List.of(), reason), AFTER_DEADLINE)).text();
    }

    @Test
    void orderRowsSecurityAndTestLetters() {
        UUID order = UUID.randomUUID();
        Rendered rows = render(EmailKind.ORDER_TEACHER, new OrderMail(order, 35, false, MONDAY, "ЗНАМЕННИК",
                List.of("🔁 4КІ1, 2 пара: КМ · Непийвода М.В., ауд. 6", "🚪 4КІ2, 4 пара: аудиторія 214")));
        assertThat(rows.subject()).isEqualTo("Розпорядження №35 на 16 листопада: ваші зміни");
        // the badge names the order and the week; a substitution row says «заміна» in words, not only by its colour
        assertThat(rows.text()).startsWith("Ваші зміни на понеділок, 16 листопада\n\n"
                        + "• 4КІ1, 2 пара: заміна — КМ · Непийвода М.В., ауд. 6\n"
                        + "• 4КІ2, 4 пара: аудиторія 214\n")
                .doesNotContain("🔁")
                .contains("Усі заміни на 16 листопада: https://rozklad.vtc.vn.ua/changes?date=2026-11-16")
                .contains("Розпорядження у PDF: https://rozklad.vtc.vn.ua/api/documents/orders/" + order + ".pdf");
        assertThat(rows.html()).contains("<span>2 рядки для вас, знаменник</span>")
                .contains(">Розпорядження №35 · знаменник</span>")
                .contains("border-left:3px solid #c4780b;").doesNotContain("🔁", "Тиждень")
                // the group and the pair, what a teacher scans for, are bold; the rest of the row is regular
                .contains("<strong style=\"font-weight:600;\">4КІ1, 2 пара:</strong> <span>заміна — КМ · Непийвода М.В., ауд. 6</span>");
        assertThat(render(EmailKind.ORDER_TEACHER, new OrderMail(order, 36, true, MONDAY, null, List.of("📌 x"))).html())
                .contains(">Доповнення №36</span>").doesNotContain("<strong");

        Rendered relinked = render(EmailKind.SECURITY_TELEGRAM_RELINKED, new RelinkedMail("Непийвода М.В.",
                "Марія (@maria)", Instant.parse("2026-11-16T08:05:00Z")));
        assertThat(relinked.subject()).isEqualTo("Ваш Telegram у «Розклад ВТФК» підключено в іншому чаті");
        // the title says what happened; the lead adds when and by whom, not the same sentence again
        assertThat(relinked.text()).contains("Ваш Telegram підключили в іншому чаті\n\n"
                + "Це сталося 16.11.2026 о 10:05, обліковий запис Telegram: Марія (@maria). "
                + "Прохання про заміни тепер надходять туди.\n")
                .contains("Якщо це були не ви, підключіть Telegram знову в кабінеті");

        Rendered test = render(EmailKind.TEST, new TestMail(Instant.now(), false));
        assertThat(test.subject()).isEqualTo("Тестовий лист від «Розклад ВТФК»");
        assertThat(test.text()).startsWith("Листи доходять\n\n")
                .contains("можна змінити в налаштуваннях: https://rozklad.vtc.vn.ua/me/notifications\n");
        // nothing to open: no button
        assertThat(test.html()).doesNotContain("bgcolor=\"#0a6bb0\"");
        // sent from the dispatcher's settings page: the footer leads back there
        assertThat(render(EmailKind.TEST, new TestMail(Instant.now(), true)).text())
                .contains("можна змінити в налаштуваннях: https://rozklad.vtc.vn.ua/admin/notifications\n");
    }

    @Test
    void textPartIsTidy() {
        List<String> letters = List.of(
                render(EmailKind.SUBSTITUTION_NOTICE, substitution("NOTIFY", null, null)).text(),
                render(EmailKind.GENERATION_FINISHED, solved(2, 40)).text(),
                render(EmailKind.TEACHER_UNREACHABLE, new UnreachableMail(UUID.randomUUID(), "Кренцін М.Д.", MONDAY,
                        true, List.of("2 пара · 4КІ1 · КМ"))).text(),
                render(EmailKind.SUBSTITUTION_CANCELLED, substitution("NOTIFY", "214", null)).text(),
                render(EmailKind.GENERATION_FINISHED, new GenerationMail(JOB, "FAILED", 0, 0, List.of(), "x", false,
                        null)).text());
        assertThat(letters).allSatisfy(text ->
                assertThat(text).doesNotContain("\n\n\n", " \n", "[(", "th:").endsWith("\n"));
    }

    @Test
    void orderRowsLoseTheirEmojiAndKeepItsMeaningAsATone() {
        assertThat(MailTexts.orderRow("🔁 4КІ1, 2 пара: КМ")).isEqualTo(new MailContent.Row(
                "4КІ1, 2 пара: заміна — КМ", null, MailContent.Tone.CHANGE));
        // the other rows already say what they are («обидві підгрупи разом», «пари не буде», «аудиторія 214»)
        assertThat(MailTexts.orderRow("👥 4КІ1, 2 пара: обидві підгрупи разом — КМ").text())
                .isEqualTo("4КІ1, 2 пара: обидві підгрупи разом — КМ");
        assertThat(MailTexts.orderRow("👥 4КІ1, 2 пара").tone()).isEqualTo(MailContent.Tone.CHANGE);
        assertThat(MailTexts.orderRow("❌ 4КІ1, 1 пара: пари не буде").tone()).isEqualTo(MailContent.Tone.CANCEL);
        assertThat(MailTexts.orderRow("🏁 4КІ1, 1 пара: пари не буде (вичитано)").tone())
                .isEqualTo(MailContent.Tone.CANCEL);
        assertThat(MailTexts.orderRow("➕ 4КІ1, 5 пара").tone()).isEqualTo(MailContent.Tone.ADD);
        assertThat(MailTexts.orderRow("🚪 4КІ1, 3 пара: аудиторія 214").tone()).isEqualTo(MailContent.Tone.ROOM);
        assertThat(MailTexts.orderRow("📌 4КІ1, 3 пара").tone()).isEqualTo(MailContent.Tone.NEUTRAL);
        // «↩️» is two code points (the arrow and the emoji variation selector): both go
        assertThat(MailTexts.orderRow("↩️ 4КІ1, 3 пара: за розкладом"))
                .isEqualTo(new MailContent.Row("4КІ1, 3 пара: за розкладом", null, MailContent.Tone.INFO));
        assertThat(MailTexts.orderRow("4КІ1 без позначки").text()).isEqualTo("4КІ1 без позначки");
        // a row a correction took out of the order reads as cancelled, the group and the pair still first
        assertThat(MailTexts.orderRow("Більше не діє: 🔁 4КІ1, 2 пара: КМ")).isEqualTo(new MailContent.Row(
                "4КІ1, 2 пара: більше не діє — заміна — КМ", null, MailContent.Tone.CANCEL));
    }

    @Test
    void correctedOrderLetterSaysWhatChangedUnderTheSameNumber() {
        UUID order = UUID.randomUUID();
        Rendered letter = render(EmailKind.ORDER_TEACHER, new OrderMail(order, 35, false, MONDAY, "ЗНАМЕННИК",
                List.of("🚪 4КІ1, 3 пара: аудиторія 12", "Більше не діє: 🔁 4КІ1, 2 пара: КМ · Непийвода М.В."),
                true));

        assertThat(letter.subject()).isEqualTo("Виправлено розпорядження №35 на 16 листопада: ваші зміни");
        assertThat(letter.text()).contains("Розпорядження на понеділок, 16 листопада виправили. Що змінилося для вас:")
                .contains("• 4КІ1, 3 пара: аудиторія 12\n")
                .contains("• 4КІ1, 2 пара: більше не діє — заміна — КМ · Непийвода М.В.\n")
                .contains("Виправлене розпорядження у PDF: https://rozklad.vtc.vn.ua/api/documents/orders/" + order
                        + ".pdf");
        assertThat(letter.html()).contains("<span>2 рядки змінено для вас, знаменник</span>")
                .contains(">Розпорядження №35 · знаменник · виправлено</span>");
    }

    @Test
    void absencePairsAndLessonsReadAsWrittenFacts() {
        assertThat(MailTexts.pairsValue("пари 1, 2")).isEqualTo("1, 2");
        // one pair keeps its word: «Пари: 3» would read as «three pairs»
        assertThat(MailTexts.pairsValue("3 пара")).isEqualTo("3 пара");
        assertThat(MailTexts.pairsValue("увесь день")).isEqualTo("Увесь день");
        assertThat(MailTexts.lessonFact("1 пара · 4ВЕ · Електротехніка"))
                .isEqualTo(new MailContent.Detail("1 пара", "4ВЕ · Електротехніка"));
        assertThat(MailTexts.lessonFact("без крапки")).isEqualTo(new MailContent.Detail("Пара", "без крапки"));
    }

    @Test
    void aChangedLetterMarksTheFactThatChanged() {
        List<MailContent.Detail> facts = List.of(new MailContent.Detail("Група", "4КІ1"),
                new MailContent.Detail("Аудиторія", "214"), new MailContent.Detail("Дисципліна", "КМ"));
        assertThat(MailTexts.markChanged(facts, "Нова аудиторія: 214 (була 6)"))
                .extracting(MailContent.Detail::changed).containsExactly(false, true, false);
        assertThat(MailTexts.markChanged(facts, "Змінено: групу, дисципліну"))
                .extracting(MailContent.Detail::changed).containsExactly(true, false, true);
        assertThat(MailTexts.markChanged(facts, "Змінено: дату, пару"))
                .extracting(MailContent.Detail::changed).containsOnly(false);
        assertThat(MailTexts.markChanged(facts, null)).isEqualTo(facts);
    }

    @Test
    void titlesKeepInitialsAndNotOnOneLine() {
        assertThat(MailContent.keepTogether("Непийвода М.В. не відповідає про заміну"))
                .isEqualTo("Непийвода\u00A0М.В. не\u00A0відповідає про заміну");
        assertThat(MailContent.keepTogether("Ткач Ж. М. не може")).isEqualTo("Ткач\u00A0Ж.\u00A0М. не\u00A0може");
        // only the particle: «нема», «Генерація не вдалася» at the start, a word ending in «не» are left alone
        assertThat(MailContent.keepTogether("Не можу, дане нема")).isEqualTo("Не\u00A0можу, дане нема");
        assertThat(MailContent.keepTogether("Розклад згенеровано без конфліктів")).doesNotContain("\u00A0");
        assertThat(MailContent.keepTogether(null)).isNull();
        // subjects keep plain spaces: they are headers, not typeset text
        assertThat(render(EmailKind.REQUEST_OVERDUE, new AdminSubstitutionMail(CHANGE, "Непийвода М.В.", MONDAY, 3,
                "4КІ1", "КМ", DEADLINE)).subject()).doesNotContain("\u00A0");
    }

    private Rendered render(EmailKind kind, MailModels.MailModel model) {
        return render(kind, model, AFTER_DEADLINE);
    }

    private Rendered render(EmailKind kind, MailModels.MailModel model, Instant leavesAt) {
        return templates.render(texts.compose(kind, model, leavesAt));
    }

    private static GenerationMail solved(long hard, long soft) {
        return new GenerationMail(JOB, "SOLVED", hard, soft, hard > 0 ? List.of(new Penalty("Накладка аудиторії",
                (int) hard)) : List.of(), null, false, null);
    }

    private static SubstitutionMail substitution(String mode, String room, String whatChanged) {
        return new SubstitutionMail(CHANGE, mode, MONDAY, 3, LocalTime.of(11, 0), LocalTime.of(12, 0), "4КІ1", 1,
                "Комп’ютерні мережі", "REPLACE_TEACHER", null, "Кренцін М.Д.", null, room, DEADLINE, whatChanged,
                false, false);
    }
}
