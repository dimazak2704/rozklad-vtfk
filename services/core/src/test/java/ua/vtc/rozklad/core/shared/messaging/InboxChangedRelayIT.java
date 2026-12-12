package ua.vtc.rozklad.core.shared.messaging;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.MessageProperties;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.contracts.events.InboxChanged;
import ua.vtc.rozklad.contracts.events.PlatformEvents;
import ua.vtc.rozklad.contracts.events.RozkladEvents;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * {@code inbox.changed} from notification travels through RabbitMQ to core and reaches only the SSE streams of
 * the account it names (all of that account's tabs), never another person's; a malformed message does not stop
 * the relay.
 */
@CoreIntegrationTest
class InboxChangedRelayIT {

    private static final Duration WAIT = Duration.ofSeconds(15);
    private static final UUID STUDENT = UUID.fromString("0190f0a0-0000-7000-8000-00000000b201");
    private static final UUID OTHER_STUDENT = UUID.fromString("0190f0a0-0000-7000-8000-00000000b202");

    @Autowired
    private WebApplicationContext context;
    @Autowired
    private RabbitTemplate rabbit;
    @Autowired
    private JsonMapper json;

    private MockMvc mvc;
    private final List<MvcResult> streams = new ArrayList<>();

    @BeforeEach
    void mockMvc() {
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @AfterEach
    void closeStreams() {
        streams.forEach(stream -> stream.getRequest().getAsyncContext().complete());
    }

    @Test
    void theCountReachesEveryTabOfTheAddressedAccountAndNobodyElse() throws Exception {
        MvcResult phone = open(TestJwts.user(STUDENT, "student-a", "STUDENT"));
        MvcResult laptop = open(TestJwts.user(STUDENT, "student-a", "STUDENT"));
        MvcResult other = open(TestJwts.user(OTHER_STUDENT, "student-b", "STUDENT"));
        MvcResult teacher = open(TestJwts.teacher());

        publish(json.writeValueAsBytes(new InboxChanged(UUID.randomUUID(), Instant.now(), 1, STUDENT, 3)));

        await().atMost(WAIT).untilAsserted(() -> {
            assertThat(content(phone)).contains("event:inbox.changed", "data: {\"unread\":3}");
            assertThat(content(laptop)).contains("event:inbox.changed", "data: {\"unread\":3}");
        });
        assertThat(content(other)).doesNotContain("inbox.changed");
        assertThat(content(teacher)).doesNotContain("inbox.changed");
    }

    @Test
    void aMalformedMessageIsDroppedAndTheRelayKeepsWorking() throws Exception {
        MvcResult other = open(TestJwts.user(OTHER_STUDENT, "student-b", "STUDENT"));

        publish("{\"accountId\":\"broken\"".getBytes(StandardCharsets.UTF_8));
        publish(json.writeValueAsBytes(new InboxChanged(UUID.randomUUID(), Instant.now(), 1, OTHER_STUDENT, 0)));

        await().atMost(WAIT).untilAsserted(() ->
                assertThat(content(other)).contains("event:inbox.changed", "data: {\"unread\":0}"));
        assertThat(content(other)).doesNotContain("broken");
    }

    private MvcResult open(JwtRequestPostProcessor token) throws Exception {
        MvcResult stream = mvc.perform(get("/api/events/stream").with(token).accept(MediaType.TEXT_EVENT_STREAM))
                .andExpect(request().asyncStarted())
                .andReturn();
        streams.add(stream);
        return stream;
    }

    private void publish(byte[] body) {
        MessageProperties properties = new MessageProperties();
        properties.setContentType(MessageProperties.CONTENT_TYPE_JSON);
        rabbit.send(RozkladEvents.EXCHANGE, PlatformEvents.INBOX_CHANGED, new Message(body, properties));
    }

    private static String content(MvcResult stream) throws Exception {
        return stream.getResponse().getContentAsString(StandardCharsets.UTF_8);
    }
}
