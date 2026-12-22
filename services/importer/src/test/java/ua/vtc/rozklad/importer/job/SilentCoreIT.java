package ua.vtc.rozklad.importer.job;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.core.task.SyncTaskExecutor;
import org.springframework.core.task.TaskExecutor;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.oauth2.client.OAuth2AuthorizedClientService;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.convention.TestBean;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.importer.catalog.CatalogSnapshot;
import ua.vtc.rozklad.importer.config.ServiceClientsConfig;
import ua.vtc.rozklad.importer.support.SeedFiles;
import ua.vtc.rozklad.importer.support.TestCatalogs;
import ua.vtc.rozklad.importer.support.TestTokens;
import ua.vtc.rozklad.importer.support.TestcontainersConfiguration;

/**
 * Core and the sign-in service accept the connection and then stay silent, over real HTTP: the call ends at the read
 * timeout, so the job leaves APPLYING (PARSING) and the worker is free for the next one.
 */
@SpringBootTest(properties = {"app.ai.provider=fake", "CORE_READ_TIMEOUT=2s", "IMPORTER_CLIENT_SECRET=it-secret"})
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class SilentCoreIT {

    private static final String TOKEN = "/oauth2/token";
    private static final String TIMETABLE = "/api/admin/import/timetable";
    /** Far beyond the read timeout: without one the call would get this late answer. */
    private static final int SILENCE_SECONDS = 15;

    private static final HttpServer SERVER = server();
    private static final List<String> KEYS = new CopyOnWriteArrayList<>();
    private static volatile String silentPath = "";
    private static volatile CountDownLatch silence = new CountDownLatch(1);
    private static volatile String catalog = "{}";

    @TestBean(name = ImportExecutorConfig.EXECUTOR)
    TaskExecutor importJobExecutor;

    static TaskExecutor importJobExecutor() {
        return new SyncTaskExecutor();
    }

    @Autowired
    MockMvc mockMvc;

    @Autowired
    JsonMapper jsonMapper;

    @Autowired
    OAuth2AuthorizedClientService authorizedClients;

    @DynamicPropertySource
    static void urls(DynamicPropertyRegistry registry) {
        String url = "http://127.0.0.1:" + SERVER.getAddress().getPort();
        registry.add("app.services.core-url", () -> url);
        registry.add("spring.security.oauth2.client.provider.rozklad-auth.token-uri", () -> url + TOKEN);
    }

    @BeforeEach
    void setUp() {
        catalog = jsonMapper.writeValueAsString(CatalogSnapshot.empty());
        silence = new CountDownLatch(1);
        KEYS.clear();
        authorizedClients.removeAuthorizedClient(ServiceClientsConfig.REGISTRATION_ID, "rozklad-importer");
    }

    @AfterEach
    void release() {
        silentPath = "";
        silence.countDown();
    }

    @AfterAll
    static void stop() {
        SERVER.stop(0);
    }

    @Test
    void aJobWhoseApplyCoreNeverAnswersFailsAndCanBeAppliedAgain() throws Exception {
        UUID id = upload();
        silentPath = TIMETABLE;

        apply(id);

        JsonNode failed = job(id);
        assertThat(failed.get("status").asString()).isEqualTo("FAILED");
        assertThat(failed.get("error").asString()).startsWith("Сервер розкладу не відповів");
        assertThat(failed.get("canApply").asBoolean()).isTrue();

        silentPath = "";
        apply(id);

        assertThat(job(id).get("status").asString()).isEqualTo("APPLIED");
        assertThat(KEYS).as("the repeat is the same step for core")
                .containsExactly("import-job:" + id + ":timetable", "import-job:" + id + ":timetable");
    }

    @Test
    void aSilentSignInServiceDoesNotHoldTheJobEither() throws Exception {
        silentPath = TOKEN;

        JsonNode parsed = job(upload());

        assertThat(parsed.get("status").asString()).isEqualTo("NEEDS_REVIEW");
        assertThat(parsed.at("/report/0/type").asString()).isEqualTo("CATALOG");
    }

    private UUID upload() throws Exception {
        String body = mockMvc.perform(multipart("/api/import/jobs")
                        .file(new MockMultipartFile("file", "schedule-2025-26.xlsx", "application/octet-stream",
                                SeedFiles.read("schedule-2025-26.xlsx")))
                        .param("kind", "TIMETABLE_XLSX").param("semesterId", TestCatalogs.SEMESTER.toString())
                        .with(TestTokens.admin()))
                .andExpect(status().isAccepted())
                .andReturn().getResponse().getContentAsString();
        return UUID.fromString(jsonMapper.readTree(body).get("id").asString());
    }

    private void apply(UUID id) throws Exception {
        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin()))
                .andExpect(status().isAccepted());
    }

    private JsonNode job(UUID id) throws Exception {
        return jsonMapper.readTree(mockMvc.perform(get("/api/import/jobs/{id}", id).with(TestTokens.admin()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
    }

    private static HttpServer server() {
        try {
            HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0);
            server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
            server.createContext("/", SilentCoreIT::answer);
            server.start();
            return server;
        } catch (IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }

    private static void answer(HttpExchange exchange) throws IOException {
        try (exchange) {
            exchange.getRequestBody().readAllBytes();
            String path = exchange.getRequestURI().getPath();
            if (path.equals(TIMETABLE)) {
                KEYS.add(exchange.getRequestHeaders().getFirst("Idempotency-Key"));
            }
            if (path.equals(silentPath)) {
                silence.await(SILENCE_SECONDS, TimeUnit.SECONDS);
            }
            String json = switch (path) {
                case TOKEN -> "{\"access_token\":\"it\",\"token_type\":\"Bearer\",\"expires_in\":300}";
                case "/api/internal/catalog/snapshot" -> catalog;
                default -> "{\"versionId\":\"00000000-0000-4000-8000-00000000eeee\"}";
            };
            byte[] body = json.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
