package ua.vtc.rozklad.notification.telegram;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import java.io.EOFException;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.net.ConnectException;
import java.net.InetSocketAddress;
import java.net.NoRouteToHostException;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutionException;
import javax.net.ssl.SSLHandshakeException;
import okhttp3.OkHttpClient;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.telegram.telegrambots.client.okhttp.OkHttpTelegramClient;
import org.telegram.telegrambots.meta.TelegramUrl;
import org.telegram.telegrambots.meta.exceptions.TelegramApiException;
import ua.vtc.rozklad.notification.telegram.ReplyMarkup.InlineButton;
import ua.vtc.rozklad.notification.telegram.ReplyMarkup.InlineKeyboard;
import ua.vtc.rozklad.notification.telegram.TelegramApi.SentMessage;

/** The adapter against a fake Bot API: requests, results and every failure kind the worker relies on. */
class OkHttpTelegramApiTest {

    private static final String TOKEN = "123456:SECRET-token-value";

    private final Map<String, String> responses = new ConcurrentHashMap<>();
    private final Map<String, Integer> statuses = new ConcurrentHashMap<>();
    private final List<String> requests = new CopyOnWriteArrayList<>();
    private HttpServer server;
    private OkHttpTelegramApi api;

    @BeforeEach
    void startFakeTelegram() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            String method = exchange.getRequestURI().getPath().replaceFirst(".*/", "").toLowerCase();
            requests.add(method + " " + new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] body = responses.getOrDefault(method, "{\"ok\":true,\"result\":true}").getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(statuses.getOrDefault(method, 200), body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        api = api(server.getAddress().getPort());
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void sendsHtmlWithInlineKeyboardAndReturnsTheMessageId() {
        responses.put("sendmessage", "{\"ok\":true,\"result\":{\"message_id\":77,\"date\":1760000000,"
                + "\"chat\":{\"id\":42,\"type\":\"private\"},\"text\":\"x\"}}");
        SentMessage sent = api.sendText(42, "<b>Привіт</b>", InlineKeyboard.rows(List.of(
                InlineButton.callback("✅ Підтверджую", "sr:c:1"))));
        assertThat(sent).isEqualTo(new SentMessage(42, 77));
        assertThat(requests.getFirst()).startsWith("sendmessage").contains("\"parse_mode\":\"html\"")
                .contains("\"callback_data\":\"sr:c:1\"").contains("\"chat_id\":\"42\"");
    }

    @Test
    void takesTheButtonsOffAMessage() {
        api.removeButtons(42, 77);
        assertThat(requests).singleElement().asString().startsWith("editmessagereplymarkup")
                .contains("\"chat_id\":\"42\"").contains("\"message_id\":77").doesNotContain("inline_keyboard");
    }

    /** One chat's own menu, and back to the common one. */
    @Test
    void theCommandMenuOfOneChat() {
        api.setChatCommands(42, List.of(new TelegramApi.BotCommandSpec("absence", "Повідомити про відсутність")));
        assertThat(requests.getLast()).startsWith("setmycommands").contains("\"command\":\"absence\"")
                .contains("\"type\":\"chat\"").contains("\"chat_id\":\"42\"");

        api.setChatCommands(42, List.of());
        assertThat(requests.getLast()).startsWith("deletemycommands").contains("\"type\":\"chat\"")
                .contains("\"chat_id\":\"42\"");
    }

    /** Results depend on who asks (BOUND_ONLY), so Telegram must not serve one user's answer to another. */
    @Test
    void inlineAnswersArePersonal() {
        api.answerInlineQuery("q-1", List.of(new TelegramApi.InlineArticle("a1", "4КІ1", "2 пари", "<b>4КІ1</b>")), 60);
        assertThat(requests.getFirst()).startsWith("answerinlinequery").contains("\"is_personal\":true")
                .contains("\"cache_time\":60");
    }

    @Test
    void identifiesTheBot() {
        responses.put("getme", "{\"ok\":true,\"result\":{\"id\":7,\"is_bot\":true,\"first_name\":\"Розклад\","
                + "\"username\":\"scheduler_vtfk_bot\"}}");
        assertThat(api.getMe()).isEqualTo(new TelegramApi.BotIdentity(7, "scheduler_vtfk_bot", "Розклад"));
    }

    @Test
    void readsTheMemberStatusOfAUserInAGroup() {
        responses.put("getchatmember", "{\"ok\":true,\"result\":{\"status\":\"administrator\",\"user\":{\"id\":42,"
                + "\"is_bot\":false,\"first_name\":\"Оля\"},\"can_be_edited\":false,\"is_anonymous\":false,"
                + "\"can_manage_chat\":true,\"can_delete_messages\":true,\"can_manage_video_chats\":true,"
                + "\"can_restrict_members\":true,\"can_promote_members\":false,\"can_change_info\":true,"
                + "\"can_invite_users\":true,\"can_post_stories\":false,\"can_edit_stories\":false,"
                + "\"can_delete_stories\":false}}");
        assertThat(api.memberStatus(-100123, 42)).isEqualTo(TelegramApi.MemberStatus.ADMINISTRATOR);
        assertThat(requests.getFirst()).startsWith("getchatmember").contains("\"chat_id\":\"-100123\"")
                .contains("\"user_id\":42");

        responses.put("getchatmember", "{\"ok\":true,\"result\":{\"status\":\"member\",\"user\":{\"id\":43,"
                + "\"is_bot\":false,\"first_name\":\"Петро\"}}}");
        assertThat(api.memberStatus(-100123, 43)).isEqualTo(TelegramApi.MemberStatus.MEMBER);
        assertThat(TelegramApi.MemberStatus.of("creator").isAdmin()).isTrue();
        assertThat(TelegramApi.MemberStatus.of("something_new").isAdmin()).isFalse();
    }

    @Test
    void tooManyRequestsCarriesRetryAfter() {
        statuses.put("sendmessage", 429);
        responses.put("sendmessage", "{\"ok\":false,\"error_code\":429,\"description\":\"Too Many Requests: "
                + "retry after 7\",\"parameters\":{\"retry_after\":7}}");
        assertThatThrownBy(() -> api.sendText(42, "x", null))
                .isInstanceOfSatisfying(TelegramApiFailure.class, failure -> {
                    assertThat(failure.isRateLimited()).isTrue();
                    assertThat(failure.retryAfterSeconds()).isEqualTo(7);
                    assertThat(failure.getMessage()).doesNotContain(TOKEN);
                });
    }

    @Test
    void editOfAnUnchangedMessageIsRecognisable() {
        statuses.put("editmessagetext", 400);
        responses.put("editmessagetext", "{\"ok\":false,\"error_code\":400,\"description\":\"Bad Request: message is "
                + "not modified: specified new message content and reply markup are exactly the same\"}");
        assertThatThrownBy(() -> api.editText(42, 77, "x", null))
                .isInstanceOfSatisfying(TelegramApiFailure.class,
                        failure -> assertThat(failure.isMessageNotModified()).isTrue());
        assertThat(requests.getFirst()).doesNotContain("reply_markup");
    }

    @Test
    void supergroupMigrationAndBlockedBot() {
        statuses.put("sendmessage", 400);
        responses.put("sendmessage", "{\"ok\":false,\"error_code\":400,\"description\":\"Bad Request: group chat was "
                + "upgraded to a supergroup chat\",\"parameters\":{\"migrate_to_chat_id\":-1001234}}");
        assertThatThrownBy(() -> api.sendText(-55, "x", null)).isInstanceOfSatisfying(TelegramApiFailure.class,
                failure -> assertThat(failure.migrateToChatId()).isEqualTo(-1001234L));

        statuses.put("sendmessage", 403);
        responses.put("sendmessage", "{\"ok\":false,\"error_code\":403,\"description\":\"Forbidden: bot was blocked by "
                + "the user\"}");
        assertThatThrownBy(() -> api.sendText(42, "x", null)).isInstanceOfSatisfying(TelegramApiFailure.class,
                failure -> assertThat(failure.isForbidden()).isTrue());
    }

    @Test
    void unreachableTelegramIsANetworkFailureWithoutTheToken() throws IOException {
        int closedPort;
        try (var socket = new java.net.ServerSocket(0)) {
            closedPort = socket.getLocalPort();
        }
        OkHttpTelegramApi unreachable = api(closedPort);
        assertThatThrownBy(() -> unreachable.sendText(42, "x", null))
                .isInstanceOfSatisfying(TelegramApiFailure.class, failure -> {
                    assertThat(failure.isNetwork()).isTrue();
                    assertThat(failure.isUnanswered()).isFalse();
                    assertThat(failure.getMessage()).doesNotContain(TOKEN).doesNotContain("SECRET");
                });
    }

    /** Telegram got the request, but the answer is late: the message may be in the chat already. */
    @Test
    void aLateAnswerIsNotTheSameAsAnUnreachableTelegram() throws IOException {
        // the backlog accepts the connection and the request, and nobody ever answers
        try (var silent = new java.net.ServerSocket(0, 5, java.net.InetAddress.getByName("127.0.0.1"))) {
            OkHttpTelegramApi slow = api(silent.getLocalPort(),
                    new OkHttpClient.Builder().readTimeout(Duration.ofMillis(300)).build());
            for (ThrowingCallable send : List.<ThrowingCallable>of(() -> slow.sendText(42, "x", null),
                    () -> slow.sendPhoto(42, new byte[]{1}, "order.png", null))) {
                assertThatThrownBy(send).isInstanceOfSatisfying(TelegramApiFailure.class, failure -> {
                    assertThat(failure.isNetwork()).isTrue();
                    assertThat(failure.isUnanswered()).isTrue();
                });
            }
        }
    }

    @Test
    void onlyAFailedConnectionProvesThatTheRequestWasNotSent() {
        assertThat(List.of(new ConnectException("Connection refused"), new UnknownHostException("api.telegram.org"),
                new NoRouteToHostException("No route to host"), new SSLHandshakeException("handshake_failure"),
                new SocketTimeoutException("Connect timed out")))
                .allSatisfy(cause -> assertThat(OkHttpTelegramApi.notSent(new TelegramApiException("x",
                        new ExecutionException(cause)))).isTrue());
        assertThat(List.of(new SocketTimeoutException("timeout"), new SocketTimeoutException("Read timed out"),
                new InterruptedIOException("timeout"), new EOFException("unexpected end of stream"),
                new SocketException("Connection reset")))
                .allSatisfy(cause -> assertThat(OkHttpTelegramApi.notSent(new TelegramApiException("x", cause)))
                        .isFalse());
    }

    private static OkHttpTelegramApi api(int port) {
        return api(port, new OkHttpClient());
    }

    private static OkHttpTelegramApi api(int port, OkHttpClient http) {
        TelegramUrl url = TelegramUrl.builder().schema("http").host("127.0.0.1").port(port).testServer(false).build();
        return new OkHttpTelegramApi(new OkHttpTelegramClient(http, TOKEN, url), TOKEN);
    }
}
