package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * The topic of a pair (D-F3: {@code PUT /api/me/journal/columns/{cid}/log}, row version, audit, the read's
 * {@code log}) and the colour of a whole column (§1.4: the existing column PUT, a LESSON column too).
 */
@CoreIntegrationTest
class ColumnTopicAndColourIT {

    private static final LocalDate THURSDAY = LocalDate.of(2026, 11, 19);

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TestClock clock;

    private MockMvc mvc;
    private JournalFixture fixture;
    private JournalColumn pair;
    private JournalColumn substitutePair;

    @BeforeEach
    void gradebook() {
        clock.stopAt(JournalFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
        pair = fixture.lesson(THURSDAY, 1, 0, fixture.owner, null);
        substitutePair = fixture.lesson(THURSDAY, 2, 0, fixture.substitute, UUID.randomUUID());
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void theOwnerWritesTheTopicOfAPairWithItsVersionAndTheReadShowsIt() throws Exception {
        String etag = read(fixture.ownerJwt()).andExpect(jsonPath("$.log", hasSize(0)))
                .andReturn().getResponse().getHeader(HttpHeaders.ETAG);

        log(fixture.ownerJwt(), pair.getId(), "  Тема 3. Патерни проєктування ", null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.columnId").value(pair.getId().toString()))
                .andExpect(jsonPath("$.topic").value("Тема 3. Патерни проєктування"))
                .andExpect(jsonPath("$.version").value(0))
                .andExpect(jsonPath("$.updatedBy").value("Кренцін М.Д."));
        log(fixture.ownerJwt(), pair.getId(), "Друга спроба", null).andExpect(status().isConflict());
        log(fixture.ownerJwt(), pair.getId(), "Тема 3. Патерни проєктування (ч. 1)", 0L)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1));
        log(fixture.ownerJwt(), pair.getId(), "Застаріла версія", 0L).andExpect(status().isConflict());

        mvc.perform(get("/api/me/journal/gradebooks/{id}", fixture.gradebookId).with(fixture.ownerJwt())
                        .header(HttpHeaders.IF_NONE_MATCH, etag))
                .andExpect(status().isOk());
        read(fixture.ownerJwt())
                .andExpect(jsonPath("$.log", hasSize(1)))
                .andExpect(jsonPath("$.log[0].columnId").value(pair.getId().toString()))
                .andExpect(jsonPath("$.log[0].topic").value("Тема 3. Патерни проєктування (ч. 1)"))
                .andExpect(jsonPath("$.log[0].version").value(1));
        read(fixture.curatorJwt()).andExpect(jsonPath("$.log[0].topic")
                .value("Тема 3. Патерни проєктування (ч. 1)"));

        log(fixture.ownerJwt(), pair.getId(), "  ", 1L).andExpect(status().isOk())
                .andExpect(jsonPath("$.topic").doesNotExist())
                .andExpect(jsonPath("$.version").value(2));
        assertThat(jdbc.queryForList("""
                        SELECT coalesce(before ->> 'topic', '-') || ' > ' || coalesce(after ->> 'topic', '-')
                        FROM journal_entry_audit WHERE gradebook_id = ? AND op = 'CONFIG' AND column_id = ?
                        """, String.class, fixture.gradebookId, pair.getId()))
                .containsExactlyInAnyOrder("- > Тема 3. Патерни проєктування",
                        "Тема 3. Патерни проєктування > Тема 3. Патерни проєктування (ч. 1)",
                        "Тема 3. Патерни проєктування (ч. 1) > -");
        assertThat(fixture.revision()).isEqualTo(3);
    }

    @Test
    void whoMayWriteATopicFollowsTheCells() throws Exception {
        log(fixture.substituteJwt(), substitutePair.getId(), "Заміна: практична 5", null).andExpect(status().isOk());
        log(fixture.substituteJwt(), pair.getId(), "Не моя пара", null).andExpect(status().isNotFound());
        log(fixture.curatorJwt(), pair.getId(), "Куратор", null).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("JOURNAL_NOT_OWNER"));
        log(fixture.strangerJwt(), pair.getId(), "Чужий", null).andExpect(status().isForbidden());
        log(TestJwts.admin(), pair.getId(), "Адмін", null).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("reason"));
        log(fixture.ownerJwt(), UUID.randomUUID(), "Немає", null).andExpect(status().isNotFound());
        log(fixture.ownerJwt(), pair.getId(), "т".repeat(501), null).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].message").value("Тема пари — не більше 500 символів."));
        // тему можна записати наперед: пара ще не почалася
        JournalColumn later = fixture.lesson(LocalDate.of(2026, 11, 26), 1, 0, fixture.owner, null);
        log(fixture.ownerJwt(), later.getId(), "Тема наступного тижня", null).andExpect(status().isOk());

        UUID module = createColumn("{\"kind\":\"MODULE\",\"title\":\"Модуль 1\",\"date\":\"2026-11-20\"}");
        log(fixture.ownerJwt(), module, "Тема", null).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("COLUMN_NOT_LESSON"));
        transaction.executeWithoutResult(status -> entityManager.find(JournalColumn.class, pair.getId()).orphan());
        log(fixture.ownerJwt(), pair.getId(), "Тема", null).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("COLUMN_ORPHANED"));
    }

    @Test
    void anyColumnTakesAPaletteColourThroughTheColumnUpdate() throws Exception {
        String path = "/api/me/journal/gradebooks/{id}/columns/{columnId}";
        String lesson = "{\"kind\":\"LESSON\",\"colour\":\"%s\",\"version\":%d}";
        updateColumn(path, pair.getId(), lesson.formatted("green", pair.getVersion()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.colour").value("green"));
        updateColumn(path, pair.getId(), lesson.formatted("teal", pair.getVersion()))
                .andExpect(status().isConflict());
        updateColumn(path, pair.getId(), "{\"kind\":\"LESSON\",\"colour\":\"teal\"}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("version"));
        updateColumn(path, pair.getId(), "{\"kind\":\"LESSON\",\"title\":\"Інша\",\"colour\":\"teal\",\"version\":1}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].message")
                        .value("У стовпці пари змінюється лише колір: решту задає розклад."));
        updateColumn(path, pair.getId(), "{\"kind\":\"LESSON\",\"colour\":\"magenta\",\"version\":1}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].message").value("Такого кольору стовпця немає в палітрі."));

        UUID module = createColumn("{\"kind\":\"MODULE\",\"title\":\"Модуль 1\",\"date\":\"2026-11-20\","
                + "\"colour\":\"violet\"}");
        // без «colour» колір лишається; порожній рядок прибирає його
        updateColumn(path, module, "{\"kind\":\"MODULE\",\"title\":\"Модуль 1а\",\"date\":\"2026-11-20\","
                + "\"version\":0}")
                .andExpect(status().isOk()).andExpect(jsonPath("$.colour").value("violet"));
        updateColumn(path, module, "{\"kind\":\"MODULE\",\"title\":\"Модуль 1а\",\"date\":\"2026-11-20\",\"version\":1,"
                + "\"colour\":\"\"}")
                .andExpect(status().isOk()).andExpect(jsonPath("$.colour").doesNotExist());
        updateColumn(path, module, "{\"kind\":\"MODULE\",\"date\":\"2026-11-20\",\"version\":2}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("title"));
        // лише колір і його пояснення (без полів опису) — для будь-якого стовпця; без кольору пояснення зникає
        updateColumn(path, module, "{\"kind\":\"MODULE\",\"colour\":\"blue\",\"colourMeaning\":\" модульний контроль \","
                + "\"version\":2}")
                .andExpect(status().isOk()).andExpect(jsonPath("$.colour").value("blue"))
                .andExpect(jsonPath("$.colourMeaning").value("модульний контроль"))
                .andExpect(jsonPath("$.title").value("Модуль 1а"));
        updateColumn(path, module, "{\"kind\":\"LAB\",\"colour\":\"blue\",\"version\":3}")
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.errors[0].field").value("kind"));
        updateColumn(path, module, "{\"kind\":\"MODULE\",\"colour\":\"\",\"version\":3}")
                .andExpect(status().isOk()).andExpect(jsonPath("$.colour").doesNotExist())
                .andExpect(jsonPath("$.colourMeaning").doesNotExist());

        read(fixture.ownerJwt())
                .andExpect(jsonPath("$.columns[?(@.id=='%s')].colour".formatted(pair.getId())).value(contains("green")));
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put(path,
                                fixture.gradebookId, pair.getId()).with(fixture.curatorJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"kind\":\"LESSON\",\"colour\":\"teal\",\"version\":1}"))
                .andExpect(status().isForbidden());
        assertThat(jdbc.queryForObject("""
                        SELECT after ->> 'colour' FROM journal_entry_audit
                        WHERE column_id = ? AND op = 'CONFIG' ORDER BY at LIMIT 1""", String.class, pair.getId()))
                .isEqualTo("green");
    }

    private UUID createColumn(String body) throws Exception {
        return ApiTestSupport.id(mvc.perform(post("/api/me/journal/gradebooks/{id}/columns", fixture.gradebookId)
                        .with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated())
                .andExpect(header().exists(HttpHeaders.LOCATION))
                .andReturn());
    }

    private ResultActions updateColumn(String path, UUID columnId, String body) throws Exception {
        return mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put(path,
                        fixture.gradebookId, columnId).with(fixture.ownerJwt())
                .contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private ResultActions read(JwtRequestPostProcessor jwt) throws Exception {
        return mvc.perform(get("/api/me/journal/gradebooks/{id}", fixture.gradebookId).with(jwt))
                .andExpect(status().isOk());
    }

    private ResultActions log(JwtRequestPostProcessor jwt, UUID columnId, String topic, Long version)
            throws Exception {
        return mvc.perform(put("/api/me/journal/columns/{id}/log", columnId).with(jwt)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"topic\":\"%s\"%s}".formatted(topic, version == null ? "" : ",\"version\":" + version)));
    }
}
