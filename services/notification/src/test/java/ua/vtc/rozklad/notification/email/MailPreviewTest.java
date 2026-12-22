package ua.vtc.rozklad.notification.email;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.notification.config.MailConfig;
import ua.vtc.rozklad.notification.config.ServiceUrlsProperties;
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
import ua.vtc.rozklad.notification.email.MailTemplates.Rendered;

/**
 * Every kind of letter with realistic data: each renders, refers to the inline logo, stays far below Gmail's
 * 102 KB clipping and leaves no template syntax or «null» behind. With {@code -Dmail.preview.dir=<dir>} the letters
 * are also written there as {@code <name>.html} and {@code <name>.txt} for a visual check in a browser; for that
 * preview only, {@code cid:} points at a copy of the logo next to them.
 */
class MailPreviewTest {

    private static final LocalDate DAY = LocalDate.of(2026, 12, 7);
    /** 14:30 Kyiv on 7.12.2026. */
    private static final Instant DEADLINE = Instant.parse("2026-12-07T12:30:00Z");
    private static final MailLinks LINKS = new MailLinks(new ServiceUrlsProperties(URI.create("http://core"),
            URI.create("http://importer"), URI.create("https://rozklad.vtc.vn.ua/")));

    private final MailTexts mailOnly = new MailTexts(LINKS, EmailKinds.withTelegram(false));
    private final MailTexts withBot = new MailTexts(LINKS, EmailKinds.withTelegram(true));
    private final MailTemplates templates = new MailTemplates(MailConfig.templateEngine());

    @Test
    void everyKindRendersWithTheLogoAndNothingLeftOver() throws IOException {
        Map<String, Rendered> letters = letters();
        Set<EmailKind> covered = EnumSet.noneOf(EmailKind.class);
        letters.keySet().forEach(name -> covered.add(EmailKind.valueOf(name.split("--")[0])));
        assertThat(covered).containsExactlyInAnyOrder(EmailKind.values());

        letters.forEach((name, letter) -> {
            assertThat(letter.html()).as(name).contains("src=\"cid:" + MailTemplates.LOGO_CID + "\"")
                    .contains("alt=\"ВТФК\"").doesNotContainPattern("src=\"https?:").doesNotContainPattern("\sth:[a-z]+=|</?th:")
                    .doesNotContain("[(");
            assertThat(letter.html().getBytes(StandardCharsets.UTF_8).length).as(name).isLessThan(60_000);
            assertThat(letter.text()).as(name).doesNotContain("null", "[(", "[/]", "\n\n\n")
                    .contains("Розклад ВТФК, Вінницький технічний фаховий коледж\n");
        });

        String dir = System.getProperty("mail.preview.dir");
        if (dir != null && !dir.isBlank()) {
            Path out = Files.createDirectories(Path.of(dir));
            Files.write(out.resolve("logo.png"), SmtpMailTransport.logo());
            for (Map.Entry<String, Rendered> letter : letters.entrySet()) {
                String file = letter.getKey().toLowerCase().replace('_', '-');
                Files.writeString(out.resolve(file + ".html"),
                        letter.getValue().html().replace("cid:" + MailTemplates.LOGO_CID, "logo.png"));
                Files.writeString(out.resolve(file + ".txt"), letter.getValue().text());
            }
        }
    }

    private Map<String, Rendered> letters() {
        UUID change = UUID.fromString("6c1f0a52-3d4e-4f60-9a7b-8c9d0e1f2a01");
        UUID job = UUID.fromString("0f9d8c1e-2a3b-4c5d-8e6f-7a8b9c0d1e2f");
        SubstitutionMail notice = substitution(change, "NOTIFY", null, false);
        SubstitutionMail request = substitution(change, "CONFIRM", null, false);
        AdminSubstitutionMail admin = new AdminSubstitutionMail(change, "Непийвода М.В.", DAY, 3, "4КІ1",
                "Комп’ютерні мережі", DEADLINE);
        List<Penalty> penalties = List.of(new Penalty("Вікна в групі", 12), new Penalty("Пари в суботу", 3),
                new Penalty("Одна пара на день", 1));

        Map<String, Rendered> letters = new LinkedHashMap<>();
        letters.put("SUBSTITUTION_NOTICE", render(EmailKind.SUBSTITUTION_NOTICE, notice));
        letters.put("SUBSTITUTION_NOTICE--mutual", render(EmailKind.SUBSTITUTION_NOTICE, new SubstitutionMail(change,
                "NOTIFY", DAY, 4, LocalTime.of(11, 50), LocalTime.of(13, 10), "3ПІ2", 0, "Бази даних",
                "REPLACE_DISCIPLINE", "Сучасні технології проєктування", "Кренцін М.Д.", "MUTUAL", "108", null, null,
                false, false)));
        letters.put("SUBSTITUTION_NOTICE--several-pairs", render(EmailKind.SUBSTITUTION_NOTICE, new SubstitutionMail(
                change, "NOTIFY", DAY, 3, LocalTime.of(11, 0), LocalTime.of(13, 10), "4КІ1", 0, "Бази даних", null, null,
                null, null, "108", null, null, false, false, 4, false)));
        letters.put("SUBSTITUTION_REQUEST", render(EmailKind.SUBSTITUTION_REQUEST, request));
        letters.put("SUBSTITUTION_CHANGED", render(EmailKind.SUBSTITUTION_CHANGED,
                substitution(change, "NOTIFY", "Нова аудиторія: 214 (була 6)", false)));
        letters.put("SUBSTITUTION_CANCELLED", render(EmailKind.SUBSTITUTION_CANCELLED, notice));
        letters.put("SUBSTITUTION_CANCELLED--reassigned", render(EmailKind.SUBSTITUTION_CANCELLED,
                notice.asReassigned()));
        letters.put("SUBSTITUTION_REMINDER", render(EmailKind.SUBSTITUTION_REMINDER, request));
        letters.put("SUBSTITUTION_REMINDER--before-the-deadline", render(EmailKind.SUBSTITUTION_REMINDER, request,
                DEADLINE.minusSeconds(60)));
        letters.put("ORDER_TEACHER", render(EmailKind.ORDER_TEACHER, new OrderMail(UUID.randomUUID(), 35, false, DAY,
                "ЗНАМЕННИК", List.of("🔁 4КІ1, 2 пара: Комп’ютерні мережі · Непийвода М.В., ауд. 6",
                "🚪 4КІ2, 4 пара: аудиторія 214", "➕ 3ПІ2, 5 пара: додатково Бази даних, ауд. 108",
                "❌ 2ЕМ1, 1 пара: пари не буде", "↩️ 4КІ1, 3 пара: за розкладом"))));
        letters.put("SECURITY_TELEGRAM_RELINKED", templates.render(withBot.compose(
                EmailKind.SECURITY_TELEGRAM_RELINKED, new RelinkedMail("Непийвода М.В.", "Марія (@maria)",
                        Instant.parse("2026-12-04T08:05:00Z")), DEADLINE.plusSeconds(60))));
        letters.put("GENERATION_FINISHED", render(EmailKind.GENERATION_FINISHED,
                new GenerationMail(job, "SOLVED", 0, 35, penalties, null, false, "NO_IMPROVEMENT")));
        letters.put("GENERATION_FINISHED--conflicts", render(EmailKind.GENERATION_FINISHED,
                new GenerationMail(job, "SOLVED", 2, 1240, List.of(new Penalty("Накладка викладача", 2),
                        new Penalty("Вікна в групі", 14)), null, false, "SAFETY_CAP")));
        letters.put("GENERATION_FINISHED--stopped", render(EmailKind.GENERATION_FINISHED,
                new GenerationMail(job, "CANCELLED", 0, 80, List.of(new Penalty("Вікна в групі", 4)), null, true,
                        "STOPPED")));
        letters.put("GENERATION_FINISHED--nothing", render(EmailKind.GENERATION_FINISHED,
                new GenerationMail(job, "CANCELLED", 0, 0, List.of(), null, false, null)));
        letters.put("GENERATION_FINISHED--failed", render(EmailKind.GENERATION_FINISHED,
                new GenerationMail(job, "FAILED", 0, 0, List.of(),
                        "java.lang.IllegalStateException: Немає лабораторії для 4КІ1 у вівторок", false, null)));
        letters.put("SUBSTITUTION_DECLINED", render(EmailKind.SUBSTITUTION_DECLINED, admin));
        letters.put("SUBSTITUTION_OBJECTION", render(EmailKind.SUBSTITUTION_OBJECTION, admin));
        letters.put("REQUEST_OVERDUE", render(EmailKind.REQUEST_OVERDUE, admin));
        letters.put("ABSENCE_REPORTED", render(EmailKind.ABSENCE_REPORTED, new AbsenceMail(UUID.randomUUID(),
                "Кренцін М.Д.", DAY, DAY.plusDays(2), "увесь день", "кабінет викладача")));
        letters.put("ABSENCE_CANCELLED", render(EmailKind.ABSENCE_CANCELLED, new AbsenceMail(UUID.randomUUID(),
                "Кренцін М.Д.", DAY, DAY, "пари 1, 2", "кабінет викладача")));
        letters.put("TEACHER_UNREACHABLE", templates.render(withBot.compose(EmailKind.TEACHER_UNREACHABLE,
                new UnreachableMail(UUID.randomUUID(), "Ткач Ж.М.", DAY, true,
                        List.of("1 пара · 4ВЕ · Електротехніка", "3 пара · 2ЕМ1 · Охорона праці")), DEADLINE.plusSeconds(60))));
        letters.put("TEACHER_NO_EMAIL", render(EmailKind.TEACHER_NO_EMAIL, new UnreachableMail(UUID.randomUUID(),
                "Ткач Ж.М.", DAY, true, List.of("1 пара · 4ВЕ · Електротехніка"), Obstacle.NO_ADDRESS.text())));
        letters.put("TEACHER_NO_EMAIL--request", render(EmailKind.TEACHER_NO_EMAIL, new UnreachableMail(
                UUID.randomUUID(), "Ткач Ж.М.", DAY, false, List.of("2 пара · 3ПІ2 · Бази даних"),
                Obstacle.OPTED_OUT.text())));
        letters.put("TEACHER_NO_EMAIL--undelivered", render(EmailKind.TEACHER_NO_EMAIL, new UnreachableMail(
                UUID.randomUUID(), "Ткач Ж.М.", DAY, true, List.of("3–4 пари · 3ПІ2 · Бази даних"),
                Obstacle.UNDELIVERED.text())));
        letters.put("TEACHER_NO_EMAIL--several", render(EmailKind.TEACHER_NO_EMAIL, UnreachableMail.ofSeveral(DAY, true,
                List.of(new UnreachableTeacher("Ткач Ж.М.", Obstacle.NO_ACCOUNT.text(),
                                List.of("1 пара · 4ВЕ · Основи електроніки", "3 пара · 2ЕМ1 · Охорона праці")),
                        new UnreachableTeacher("Харченко О.А.", Obstacle.NO_ACCOUNT.text(),
                                List.of("1 пара · 3Ф · Іноземна мова")),
                        new UnreachableTeacher("Метелиця А.О.", Obstacle.NO_ACCOUNT.text(),
                                List.of("3 пара · 4ЕА1 · Технічне обслуговування і ремонт електрообладнання"))))));
        letters.put("TEST", render(EmailKind.TEST, new TestMail(Instant.now(), false)));
        return letters;
    }

    private Rendered render(EmailKind kind, MailModel model) {
        return render(kind, model, DEADLINE.plusSeconds(60));
    }

    private Rendered render(EmailKind kind, MailModel model, Instant leavesAt) {
        return templates.render(mailOnly.compose(kind, model, leavesAt));
    }

    private static SubstitutionMail substitution(UUID change, String mode, String whatChanged, boolean confirmed) {
        return new SubstitutionMail(change, mode, DAY, 2, LocalTime.of(10, 5), LocalTime.of(11, 25), "4КІ1", 1,
                "Об’єктно-орієнтоване програмування", "REPLACE_TEACHER", null, "Кренцін М.Д.", null, "214",
                DEADLINE, whatChanged, confirmed, false);
    }
}
