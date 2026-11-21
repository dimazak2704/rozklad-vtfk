package ua.vtc.rozklad.notification.inbox;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.core.AmqpAdmin;
import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.BindingBuilder;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.core.QueueBuilder;
import org.springframework.amqp.core.TopicExchange;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.contracts.events.InboxChanged;
import ua.vtc.rozklad.contracts.events.PlatformEvents;
import ua.vtc.rozklad.contracts.events.RozkladEvents;
import ua.vtc.rozklad.notification.config.TokenRoles;
import ua.vtc.rozklad.notification.support.IntegrationTest;

/**
 * The in-app inbox end to end: own items only, keyset pages, dedup on redelivery, read marks, the 90-day
 * retention and {@code inbox.changed} after commit (one per account and transaction, nothing on rollback).
 */
class InboxIT extends IntegrationTest {

    private static final UUID STUDENT = UUID.fromString("0190f0a0-0000-7000-8000-00000000d001");
    private static final UUID OTHER_STUDENT = UUID.fromString("0190f0a0-0000-7000-8000-00000000d002");
    private static final UUID TEACHER = UUID.fromString("0190f0a0-0000-7000-8000-00000000d003");
    private static final String KIND = "STUDENT_GRADES_DIGEST";

    @Autowired
    private InboxWriter writer;
    @Autowired
    private InboxRetention retention;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private TransactionTemplate transaction;
    @Autowired
    private AmqpAdmin amqp;
    @Autowired
    private RabbitTemplate rabbit;
    @Autowired
    private TopicExchange rozkladEventsExchange;
    @Autowired
    private JsonMapper json;

    private String probe;

    @BeforeEach
    void cleanInboxAndListen() {
        jdbc.execute("TRUNCATE inbox_item");
        // не auto-delete (кожен receive() з тайм-аутом підписується й відписується) і durable:
        // RabbitMQ 4 не дозволяє тимчасових неексклюзивних черг; видаляємо її після тесту
        Queue queue = QueueBuilder.durable("notification-it.inbox." + UUID.randomUUID()).build();
        probe = amqp.declareQueue(queue);
        Binding binding = BindingBuilder.bind(queue).to(rozkladEventsExchange).with(PlatformEvents.INBOX_CHANGED);
        amqp.declareBinding(binding);
    }

    @AfterEach
    void dropProbe() {
        amqp.deleteQueue(probe);
    }

    @Test
    void aPersonSeesOnlyOwnItemsAndCannotTouchAnotherOnes() throws Exception {
        write(STUDENT, "Нова оцінка з СТП", "k1");
        write(OTHER_STUDENT, "Нова оцінка з КМ", "k1");
        UUID foreign = idOf(OTHER_STUDENT, "k1");

        mockMvc.perform(get("/api/notify/inbox").with(as(STUDENT, "STUDENT")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items", hasSize(1)))
                .andExpect(jsonPath("$.items[0].title").value("Нова оцінка з СТП"))
                .andExpect(jsonPath("$.items[0].kind").value(KIND))
                .andExpect(jsonPath("$.items[0].read").value(false))
                .andExpect(jsonPath("$.nextCursor").value(nullValue()));
        mockMvc.perform(post("/api/notify/inbox/{id}/read", foreign).with(as(STUDENT, "STUDENT")))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:not-found"))
                .andExpect(jsonPath("$.detail").value(Inbox.NOT_FOUND));
        mockMvc.perform(post("/api/notify/inbox/{id}/read", UUID.randomUUID()).with(as(STUDENT, "STUDENT")))
                .andExpect(status().isNotFound());
        mockMvc.perform(get("/api/notify/inbox/unread-count").with(as(OTHER_STUDENT, "STUDENT")))
                .andExpect(jsonPath("$.unread").value(1));
        mockMvc.perform(post("/api/notify/inbox/read-all").with(as(STUDENT, "STUDENT")))
                .andExpect(jsonPath("$.unread").value(0));
        mockMvc.perform(get("/api/notify/inbox/unread-count").with(as(OTHER_STUDENT, "STUDENT")))
                .andExpect(jsonPath("$.unread").value(1));
    }

    @Test
    void teachersAndAdminsHaveAnInboxButGuestsAndServicesDoNot() throws Exception {
        write(TEACHER, "Відомість готова", "doc-1");

        mockMvc.perform(get("/api/notify/inbox/unread-count").with(as(TEACHER, "TEACHER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.unread").value(1));
        mockMvc.perform(get("/api/notify/inbox").with(as(UUID.randomUUID(), "ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items", hasSize(0)));
        mockMvc.perform(get("/api/notify/inbox")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/notify/inbox").with(as(UUID.randomUUID(), "SERVICE")))
                .andExpect(status().isForbidden());
    }

    @Test
    void pagesFollowTheCursorNewestFirstWithoutGapsOrRepeats() throws Exception {
        for (int i = 1; i <= 5; i++) {
            write(STUDENT, "Сповіщення " + i, "page-" + i);
            if (i != 2) { // 2 і 3 мають однаковий час: порядок вирішує id
                clock.advance(Duration.ofMinutes(1));
            }
        }

        List<String> titles = new ArrayList<>();
        String cursor = null;
        int pages = 0;
        do {
            var request = get("/api/notify/inbox").param("limit", "2").with(as(STUDENT, "STUDENT"));
            if (cursor != null) {
                request.param("cursor", cursor);
            }
            String body = mockMvc.perform(request).andExpect(status().isOk()).andReturn().getResponse()
                    .getContentAsString();
            var page = json.readTree(body);
            page.get("items").forEach(item -> titles.add(item.get("title").asString()));
            cursor = page.get("nextCursor").isNull() ? null : page.get("nextCursor").asString();
            pages++;
        } while (cursor != null && pages < 10);

        assertThat(pages).isEqualTo(3);
        assertThat(titles).hasSize(5).doesNotHaveDuplicates();
        assertThat(titles.subList(0, 2)).containsExactly("Сповіщення 5", "Сповіщення 4");
        assertThat(titles.getLast()).isEqualTo("Сповіщення 1");
    }

    @Test
    void aBadCursorOrLimitIsAValidationError() throws Exception {
        mockMvc.perform(get("/api/notify/inbox").param("cursor", "not-a-cursor!").with(as(STUDENT, "STUDENT")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("cursor"));
        mockMvc.perform(get("/api/notify/inbox").param("limit", "0").with(as(STUDENT, "STUDENT")))
                .andExpect(status().isBadRequest());
        mockMvc.perform(get("/api/notify/inbox").param("limit", "51").with(as(STUDENT, "STUDENT")))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post("/api/notify/inbox/not-a-uuid/read").with(as(STUDENT, "STUDENT")))
                .andExpect(status().isBadRequest());
    }

    @Test
    void aRedeliveredEventWritesOnceAndTheKeyIsPerAccount() {
        assertThat(write(STUDENT, "Нова оцінка", "event-42:inbox")).isTrue();
        assertThat(write(STUDENT, "Нова оцінка (повтор)", "event-42:inbox")).isFalse();
        assertThat(write(OTHER_STUDENT, "Нова оцінка", "event-42:inbox")).isTrue();

        assertThat(jdbc.queryForObject("SELECT count(*) FROM inbox_item WHERE account_id = ?", Long.class, STUDENT))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT title FROM inbox_item WHERE account_id = ?", String.class, STUDENT))
                .isEqualTo("Нова оцінка");
    }

    @Test
    void readingIsIdempotentAndReadAllLeavesNothingUnread() throws Exception {
        write(STUDENT, "Перша", "a");
        clock.advance(Duration.ofMinutes(1));
        write(STUDENT, "Друга", "b");
        UUID first = idOf(STUDENT, "a");

        mockMvc.perform(post("/api/notify/inbox/{id}/read", first).with(as(STUDENT, "STUDENT")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.unread").value(1));
        mockMvc.perform(post("/api/notify/inbox/{id}/read", first).with(as(STUDENT, "STUDENT")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.unread").value(1));
        mockMvc.perform(get("/api/notify/inbox").with(as(STUDENT, "STUDENT")))
                .andExpect(jsonPath("$.items[0].read").value(false))
                .andExpect(jsonPath("$.items[1].read").value(true));
        mockMvc.perform(post("/api/notify/inbox/read-all").with(as(STUDENT, "STUDENT")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.unread").value(0));
    }

    @Test
    void readAllAlsoMarksItemsStampedAfterTheCurrentStandTime() throws Exception {
        write(STUDENT, "З попереднього запуску стенда", "earlier-run");
        // новий up --time переносить годинник стенда назад
        clock.advance(Duration.ofDays(-1));
        write(STUDENT, "Свіже", "fresh");

        mockMvc.perform(post("/api/notify/inbox/read-all").with(as(STUDENT, "STUDENT")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.unread").value(0));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inbox_item WHERE read_at IS NULL", Long.class))
                .isZero();
    }

    @Test
    void itemsOlderThanNinetyDaysAreRemoved() {
        write(STUDENT, "Старе", "old");
        clock.advance(Duration.ofDays(2));
        write(STUDENT, "Свіже", "fresh");
        clock.advance(InboxRetention.RETENTION.minusDays(1));

        assertThat(retention.purge()).isEqualTo(1);
        assertThat(jdbc.queryForList("SELECT title FROM inbox_item", String.class)).containsExactly("Свіже");
    }

    @Test
    void inboxChangedGoesOutAfterCommitOncePerTransactionWithTheCount() throws Exception {
        transaction.executeWithoutResult(tx -> {
            write(STUDENT, "Перша", "tx-1");
            write(STUDENT, "Друга", "tx-2");
            write(STUDENT, "Друга (повтор)", "tx-2");
        });

        InboxChanged changed = nextEvent();
        assertThat(changed.accountId()).isEqualTo(STUDENT);
        assertThat(changed.unread()).isEqualTo(2);
        assertThat(rabbit.receive(probe, 500)).as("one event per account and transaction").isNull();

        mockMvc.perform(post("/api/notify/inbox/{id}/read", idOf(STUDENT, "tx-1")).with(as(STUDENT, "STUDENT")))
                .andExpect(status().isOk());
        assertThat(nextEvent().unread()).isEqualTo(1);

        mockMvc.perform(post("/api/notify/inbox/{id}/read", idOf(STUDENT, "tx-1")).with(as(STUDENT, "STUDENT")))
                .andExpect(status().isOk());
        assertThat(rabbit.receive(probe, 500)).as("reading a read item changes nothing").isNull();
    }

    @Test
    void aRolledBackWriteIsNeitherStoredNorAnnounced() {
        transaction.executeWithoutResult(tx -> {
            write(STUDENT, "Не відбудеться", "rollback");
            tx.setRollbackOnly();
        });

        assertThat(jdbc.queryForObject("SELECT count(*) FROM inbox_item", Long.class)).isZero();
        assertThat(rabbit.receive(probe, 500)).isNull();
    }

    private boolean write(UUID account, String title, String dedupKey) {
        return writer.write(account, KIND, title, "Відкрийте «Мої оцінки», щоб побачити деталі.", "/s/grades",
                dedupKey);
    }

    private UUID idOf(UUID account, String dedupKey) {
        return jdbc.queryForObject("SELECT id FROM inbox_item WHERE account_id = ? AND dedup_key = ?", UUID.class,
                account, dedupKey);
    }

    private InboxChanged nextEvent() {
        Message message = rabbit.receive(probe, 5000);
        assertThat(message).as("inbox.changed published").isNotNull();
        assertThat(message.getMessageProperties().getReceivedExchange()).isEqualTo(RozkladEvents.EXCHANGE);
        InboxChanged event = json.readValue(message.getBody(), InboxChanged.class);
        assertThat(message.getMessageProperties().getMessageId()).isEqualTo(event.eventId().toString());
        return event;
    }

    private static JwtRequestPostProcessor as(UUID account, String role) {
        return jwt().jwt(token -> token.subject(account.toString())
                        .tokenValue("token-" + account)
                        .claim("roles", List.of(role))
                        .claim("preferred_username", "user"))
                .authorities(TokenRoles::authorities);
    }
}
