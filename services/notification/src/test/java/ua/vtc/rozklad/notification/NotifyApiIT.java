package ua.vtc.rozklad.notification;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.matchesPattern;
import static org.hamcrest.Matchers.nullValue;
import static org.hamcrest.Matchers.startsWith;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.contracts.OrderStatus;
import ua.vtc.rozklad.notification.binding.BindingCodeRepository;
import ua.vtc.rozklad.notification.core.CoreDtos.MailRecipient;
import ua.vtc.rozklad.notification.support.CoreFixtures;
import ua.vtc.rozklad.notification.support.IntegrationTest;
import ua.vtc.rozklad.notification.support.Order35;

/** REST of CONTRACTS §6: binding codes, bindings, bot status and the Telegram webhook. */
class NotifyApiIT extends IntegrationTest {

    private static final String ACCESS_CHANGED = "Ваш доступ змінено, увійдіть ще раз.";

    @Autowired
    private JsonMapper json;
    @Autowired
    private BindingCodeRepository codeRows;

    private static final String CODE = "[ABCDEFGHJKLMNPQRSTUVWXYZ2-9]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ2-9]{4}";

    @Test
    void adminCreatesCodesForEveryBindingType() throws Exception {
        createCode(admin(), "{\"type\":\"GROUP_CHAT\",\"groupId\":\"" + CoreFixtures.GROUP_4KI1 + "\"}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(matchesPattern(CODE)))
                .andExpect(jsonPath("$.deepLink").value(matchesPattern(
                        "https://t\\.me/scheduler_vtfk_bot\\?start=[A-Z2-9]{8}")))
                .andExpect(jsonPath("$.groupLink").value(startsWith("https://t.me/scheduler_vtfk_bot?startgroup=")))
                .andExpect(jsonPath("$.command").value(matchesPattern("/bind " + CODE)))
                .andExpect(jsonPath("$.label").value("4КІ1"))
                .andExpect(jsonPath("$.expiresAt").value("2026-10-20T05:00:00Z"));
        createCode(admin(), "{\"type\":\"TEACHER\",\"teacherId\":\"" + CoreFixtures.TEACHER_NEPYIVODA + "\"}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.label").value("Непийвода М.В."))
                .andExpect(jsonPath("$.groupLink").value(nullValue()));
        createCode(admin(), "{\"type\":\"SUBSCRIBER\",\"groupId\":\"" + CoreFixtures.GROUP_4KI2 + "\"}")
                .andExpect(status().isOk()).andExpect(jsonPath("$.label").value("4КІ2"));
        createCode(admin(), "{\"type\":\"ADMIN_CHAT\"}")
                .andExpect(status().isOk()).andExpect(jsonPath("$.label").value("Службовий чат"));
    }

    /** The format is checked before the body; missing required fields of the order are named. */
    @Test
    void renderNamesTheFormatAndTheMissingFields() throws Exception {
        mockMvc.perform(post("/api/documents/orders/render").param("format", "exe").with(admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("format"));
        mockMvc.perform(post("/api/documents/orders/render").param("format", "pdf").with(admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("id"));
        mockMvc.perform(get("/api/notify/deliveries").param("size", "100000").with(admin()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("size"));
        mockMvc.perform(get(java.net.URI.create("/api/notify/x/../bot")).with(admin()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:bad-request"));
    }

    @Test
    void invalidRequestsAreExplained() throws Exception {
        createCode(admin(), "{}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("type"))
                .andExpect(jsonPath("$.errors[0].message").value("Оберіть тип прив’язки."));
        createCode(admin(), "{\"type\":\"GROUP_CHAT\"}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("groupId"))
                .andExpect(jsonPath("$.errors[0].message").value("Оберіть групу."));
        createCode(admin(), "{\"type\":\"TEACHER\"}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("teacherId"));
        createCode(admin(), "{\"type\":\"GROUP_CHAT\",\"groupId\":\"" + CoreFixtures.SEMESTER + "\"}")
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").value("Групу не знайдено."));
        createCode(admin(), "{\"type\":\"PIGEON\"}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:validation"))
                .andExpect(jsonPath("$.errors[0].field").value("type"))
                .andExpect(jsonPath("$.errors[0].message").value(startsWith("Допустимі значення: ")));
    }

    @Test
    void teacherCreatesOnlyHisOwnCode() throws Exception {
        createCode(teacher("teacher-token"), "{\"type\":\"TEACHER\"}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.label").value("Непийвода М.В."));
        createCode(teacher("teacher-token"), "{\"type\":\"TEACHER\",\"teacherId\":\""
                + CoreFixtures.TEACHER_KRENTSIN + "\"}")
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.detail").value("Можна створити код лише для власного Telegram."));
        createCode(teacher("teacher-token"), "{\"type\":\"GROUP_CHAT\",\"groupId\":\"" + CoreFixtures.GROUP_4KI1 + "\"}")
                .andExpect(status().isForbidden());
        createCode(teacher("unlinked-token"), "{\"type\":\"TEACHER\"}")
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("teacher-not-linked"));
    }

    /**
     * The token lives up to 15 minutes after the access is taken away; a code issued with it would bind a chat that
     * stays bound for good.
     */
    @Test
    void anAccountThatLostItsAccessGetsNoCode() throws Exception {
        String ownCode = "{\"type\":\"TEACHER\"}";
        String serviceCode = "{\"type\":\"ADMIN_CHAT\"}";
        core.addMailRecipient(teacherAccount(true, true, false));
        createCode(teacher("teacher-token"), ownCode).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.detail").value(ACCESS_CHANGED))
                .andExpect(jsonPath("$.code").doesNotExist());
        core.reset();
        core.addMailRecipient(teacherAccount(false, false, false));
        createCode(teacher("teacher-token"), ownCode).andExpect(status().isForbidden());

        core.addMailRecipient(adminAccount(List.of("ADMIN"), true));
        createCode(admin(), serviceCode).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.detail").value(ACCESS_CHANGED));
        core.reset();
        // the role was taken away, the account stays
        core.addMailRecipient(adminAccount(List.of("DISPATCHER"), false));
        createCode(admin(), serviceCode).andExpect(status().isForbidden());

        // an account the sign-in service does not know any more
        createCode(token("ADMIN", "removed", "removed-token"), serviceCode).andExpect(status().isForbidden());
        assertThat(codeRows.count()).isZero();
    }

    @Test
    void aDemoTeacherStillGetsHisCode() throws Exception {
        core.addMailRecipient(teacherAccount(true, false, true));
        createCode(teacher("teacher-token"), "{\"type\":\"TEACHER\"}").andExpect(status().isOk());
    }

    @Test
    void noCodeWhileTheAccountCannotBeChecked() throws Exception {
        core.setMailRecipientsUnavailable(true);
        createCode(admin(), "{\"type\":\"ADMIN_CHAT\"}").andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:service-unavailable"));
        assertThat(codeRows.count()).isZero();
    }

    @Test
    void teacherSeesWhetherHisOwnTelegramIsBound() throws Exception {
        mockMvc.perform(get("/api/notify/bindings/me").with(teacher("teacher-token")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.teacherId").value(CoreFixtures.TEACHER_NEPYIVODA.toString()))
                .andExpect(jsonPath("$.teacherName").value("Непийвода М.В."))
                .andExpect(jsonPath("$.bound").value(false))
                .andExpect(jsonPath("$.binding").value(nullValue()))
                .andExpect(jsonPath("$.botLink").value("https://t.me/scheduler_vtfk_bot"));

        teacherChat(4242L, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.");
        teacherChat(4343L, CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.");
        mockMvc.perform(get("/api/notify/bindings/me").with(teacher("teacher-token")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.bound").value(true))
                .andExpect(jsonPath("$.binding.type").value("TEACHER"))
                .andExpect(jsonPath("$.binding.teacherId").value(CoreFixtures.TEACHER_NEPYIVODA.toString()))
                .andExpect(jsonPath("$.binding.chatId").value("•••4242"));

        mockMvc.perform(get("/api/notify/bindings/me").with(teacher("unlinked-token")))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("teacher-not-linked"));
        mockMvc.perform(get("/api/notify/bindings/me")).andExpect(status().isUnauthorized());
    }

    /**
     * The Telegram and e-mail admin are the system area: a dispatcher sees it, but only the admin changes it. His
     * own Telegram he binds himself, like a teacher.
     */
    @Test
    void dispatcherReadsTheNotificationAdminButChangesNothing() throws Exception {
        owner();
        var group = groupChatOf(-1001234567890L, CoreFixtures.GROUP_4KI1, "4КІ1");
        RequestPostProcessor dispatcher = dispatcher();

        mockMvc.perform(get("/api/notify/bindings").with(dispatcher))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2));
        for (String path : java.util.List.of("/api/notify/bot", "/api/notify/deliveries",
                "/api/notify/events/dead-letters", "/api/notify/email/status", "/api/notify/email/deliveries",
                "/api/notify/email/reach?teacherId=" + CoreFixtures.TEACHER_KRENTSIN)) {
            mockMvc.perform(get(path).with(dispatcher)).andExpect(status().isOk());
        }

        mockMvc.perform(delete("/api/notify/bindings/" + group.getId()).with(dispatcher))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:forbidden"));
        mockMvc.perform(patch("/api/notify/bindings/" + group.getId()).with(dispatcher)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"digestEnabled\":true}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/notify/test").with(dispatcher)).andExpect(status().isForbidden());
        mockMvc.perform(post("/api/notify/events/dead-letters/replay").with(dispatcher))
                .andExpect(status().isForbidden());
        assertThat(bindings.groupChat(-1001234567890L)).as("nothing was unbound or switched").get()
                .extracting(b -> b.isDigestEnabled()).isEqualTo(false);
        assertThat(telegram.sentTo(OWNER_CHAT)).as("no test message to the owner's chat").isEmpty();

        createCode(dispatcher, "{\"type\":\"GROUP_CHAT\",\"groupId\":\"" + CoreFixtures.GROUP_4KI1 + "\"}")
                .andExpect(status().isForbidden());
        createCode(dispatcher, "{\"type\":\"ADMIN_CHAT\"}").andExpect(status().isForbidden());
        createCode(dispatcher, "{\"type\":\"TEACHER\"}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.label").value("Кренцін М.Д."));
        mockMvc.perform(get("/api/notify/bindings/me").with(dispatcher))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.teacherId").value(CoreFixtures.TEACHER_KRENTSIN.toString()));
    }

    /** The order draft preview is the dispatcher's daily work. */
    @Test
    void dispatcherRendersAnOrderDraft() throws Exception {
        mockMvc.perform(post("/api/documents/orders/render").param("format", "docx").with(dispatcher())
                        .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(
                                Order35.payload(OrderStatus.DRAFT, null))))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));
    }

    @Test
    void coreOutageIsAnHonest503() throws Exception {
        core.setUnavailable(true);
        createCode(admin(), "{\"type\":\"GROUP_CHAT\",\"groupId\":\"" + CoreFixtures.GROUP_4KI1 + "\"}")
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.detail").value("Сервіс розкладу тимчасово недоступний. Спробуйте за хвилину."));
    }

    @Test
    void bindingsAreListedWithMaskedChatIdsAndCanBeRemoved() throws Exception {
        owner();
        var group = groupChatOf(-1001234567890L, CoreFixtures.GROUP_4KI1, "4КІ1");
        mockMvc.perform(get("/api/notify/bindings").with(admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[?(@.type == 'GROUP_CHAT')].chatId").value("-•••7890"))
                .andExpect(jsonPath("$[?(@.type == 'GROUP_CHAT')].groupCode").value("4КІ1"))
                .andExpect(jsonPath("$[?(@.type == 'ADMIN_CHAT')].title").value("Чат власника бота"));

        mockMvc.perform(delete("/api/notify/bindings/" + group.getId()).with(admin())).andExpect(status().isNoContent());
        mockMvc.perform(delete("/api/notify/bindings/" + group.getId()).with(admin())).andExpect(status().isNotFound());
        mockMvc.perform(get("/api/notify/bindings").with(teacher("teacher-token"))).andExpect(status().isForbidden());
    }

    @Test
    void adminSwitchesTheMorningScheduleOfAGroupChatInTheWebPanel() throws Exception {
        var group = groupChatOf(-1001234567890L, CoreFixtures.GROUP_4KI1, "4КІ1");
        var teacherChat = teacherChat(2001, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.");
        // новий чат групи — без ранкового розкладу
        mockMvc.perform(get("/api/notify/bindings").with(admin()))
                .andExpect(jsonPath("$[?(@.type == 'GROUP_CHAT')].digestEnabled").value(false));

        mockMvc.perform(patch("/api/notify/bindings/" + group.getId()).with(admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"digestEnabled\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(group.getId().toString()))
                .andExpect(jsonPath("$.digestEnabled").value(true))
                .andExpect(jsonPath("$.chatId").value("-•••7890"));
        assertThat(bindings.groupChat(-1001234567890L)).get().extracting(b -> b.isDigestEnabled()).isEqualTo(true);

        mockMvc.perform(patch("/api/notify/bindings/" + teacherChat.getId()).with(admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"digestEnabled\":true}"))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("digest-not-supported"))
                .andExpect(jsonPath("$.detail").value("Ранковий розклад надсилається лише в чати груп і підписникам."));
        mockMvc.perform(patch("/api/notify/bindings/" + group.getId()).with(admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("digestEnabled"));
        mockMvc.perform(patch("/api/notify/bindings/" + CoreFixtures.SEMESTER).with(admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"digestEnabled\":false}"))
                .andExpect(status().isNotFound());
        mockMvc.perform(patch("/api/notify/bindings/" + group.getId()).with(teacher("teacher-token"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"digestEnabled\":false}"))
                .andExpect(status().isForbidden());
        assertThat(bindings.groupChat(-1001234567890L)).get().extracting(b -> b.isDigestEnabled()).isEqualTo(true);
    }

    @Test
    void botStatusSaysWhyItDoesNotReceiveUpdates() throws Exception {
        mockMvc.perform(get("/api/notify/bot").with(admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("scheduler_vtfk_bot"))
                .andExpect(jsonPath("$.link").value("https://t.me/scheduler_vtfk_bot"))
                .andExpect(jsonPath("$.mode").value("WEBHOOK"))
                .andExpect(jsonPath("$.connected").value(false))
                .andExpect(jsonPath("$.problem").value(startsWith("Бот не отримує повідомлень: вебхук не зареєстровано")));
    }

    @Test
    void webhookChecksTheSecretAndDispatchesTheUpdate() throws Exception {
        owner();
        String update = """
                {"update_id":501,"message":{"message_id":5,"date":1760000000,
                 "from":{"id":1000,"is_bot":false,"first_name":"Власник"},
                 "chat":{"id":1000,"type":"private","first_name":"Власник"},"text":"/start"}}""";
        mockMvc.perform(post("/api/notify/telegram/webhook").contentType(MediaType.APPLICATION_JSON).content(update))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/notify/telegram/webhook").header("X-Telegram-Bot-Api-Secret-Token", "wrong")
                        .contentType(MediaType.APPLICATION_JSON).content(update))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/notify/telegram/webhook").header("X-Telegram-Bot-Api-Secret-Token", WEBHOOK_SECRET)
                        .contentType(MediaType.APPLICATION_JSON).content(update))
                .andExpect(status().isOk());
        await(Duration.ofSeconds(10), () -> !telegram.sentTo(OWNER_CHAT).isEmpty());
        assertThat(telegram.lastSentTo(OWNER_CHAT).text()).contains("Я бот розкладу ВТФК");

        mockMvc.perform(post("/api/notify/telegram/webhook").header("X-Telegram-Bot-Api-Secret-Token", WEBHOOK_SECRET)
                        .contentType(MediaType.APPLICATION_JSON).content("{broken"))
                .andExpect(status().isBadRequest());
    }

    /** A Telegram update is a few kilobytes; a bigger body, valid or not, is refused before it is parsed. */
    @Test
    void webhookRefusesAnOversizedUpdate() throws Exception {
        owner();
        String update = """
                {"update_id":502,"message":{"message_id":6,"date":1760000000,
                 "from":{"id":1000,"is_bot":false,"first_name":"Власник"},
                 "chat":{"id":1000,"type":"private","first_name":"Власник"},"text":"%s"}}"""
                .formatted("a".repeat(300 * 1024));
        mockMvc.perform(post("/api/notify/telegram/webhook").header("X-Telegram-Bot-Api-Secret-Token", WEBHOOK_SECRET)
                        .contentType(MediaType.APPLICATION_JSON).content(update))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("body"))
                .andExpect(jsonPath("$.errors[0].message").value("Оновлення Telegram завелике."));
        assertThat(telegram.sentTo(OWNER_CHAT)).isEmpty();
    }

    private static MailRecipient teacherAccount(boolean enabled, boolean revoked, boolean demo) {
        return new MailRecipient(CoreFixtures.NEPYIVODA_ACCOUNT, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.",
                "nepyivoda", null, false, List.of("TEACHER"), enabled, revoked, demo);
    }

    private static MailRecipient adminAccount(List<String> roles, boolean revoked) {
        return new MailRecipient(CoreFixtures.ADMIN_ACCOUNT, null, "Адміністратор", "admin", null, false, roles, true,
                revoked, false);
    }

    private static RequestPostProcessor dispatcher() {
        return token("DISPATCHER", "dispatcher", "dispatcher-token");
    }

    private ResultActions createCode(RequestPostProcessor caller, String body) throws Exception {
        return mockMvc.perform(post("/api/notify/bindings/codes").with(caller)
                .contentType(MediaType.APPLICATION_JSON).content(body));
    }
}
