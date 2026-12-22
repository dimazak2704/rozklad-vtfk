package ua.vtc.rozklad.notification.orders;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.io.ByteArrayInputStream;
import java.time.Clock;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.apache.poi.xwpf.usermodel.XWPFParagraph;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.contracts.OrderKind;
import ua.vtc.rozklad.contracts.OrderRowType;
import ua.vtc.rozklad.contracts.OrderStatus;
import ua.vtc.rozklad.contracts.events.EventEnvelope;
import ua.vtc.rozklad.contracts.events.OrderPayload;
import ua.vtc.rozklad.contracts.events.OrderPublished;
import ua.vtc.rozklad.notification.events.EventHandlers;
import ua.vtc.rozklad.notification.support.CoreFixtures;
import ua.vtc.rozklad.notification.support.FakeTelegramClient.Photo;
import ua.vtc.rozklad.notification.support.IntegrationTest;
import ua.vtc.rozklad.notification.support.Order35;

/** order.published → only own rows to each group chat and teacher, summary to admins, public documents. */
class OrderDistributionIT extends IntegrationTest {

    private static final long CHAT_4KI1 = -100411;
    private static final long CHAT_4KI2 = -100412;
    private static final long CHAT_2KI3 = -100999;
    private static final long NEPYIVODA = 2001;
    private static final long KRENTSIN = 2002;

    @Autowired
    private EventHandlers handlers;
    @Autowired
    private JsonMapper json;
    @Autowired
    private JdbcTemplate jdbc;

    @BeforeEach
    void chats() {
        owner();
        groupChatOf(CHAT_4KI1, CoreFixtures.GROUP_4KI1, "4КІ1");
        groupChatOf(CHAT_4KI2, CoreFixtures.GROUP_4KI2, "4КІ2");
        groupChatOf(CHAT_2KI3, CoreFixtures.GROUP_2KI3, "2КІ3");
        teacherChat(NEPYIVODA, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.");
        teacherChat(KRENTSIN, CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.");
    }

    @Test
    void everyChatGetsOnlyItsRowsAndThePicture() throws Exception {
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), Order35.payload()));
        worker.drain();

        assertThat(telegram.lastSentTo(CHAT_4KI1).text()).startsWith("📢 <b>4КІ1</b> · зміни на понеділок, 19 жовтня")
                .contains("<b>НДКС · Непийвода</b>").doesNotContain("ОПЦЗ");
        assertThat(telegram.lastSentTo(CHAT_4KI2).text()).contains("<b>ОПЦЗ · Ганза</b>").doesNotContain("НДКС");
        assertThat(telegram.sentTo(CHAT_2KI3)).isEmpty();
        assertThat(telegram.photosTo(CHAT_2KI3)).isEmpty();

        Photo picture = telegram.photosTo(CHAT_4KI1).getFirst();
        assertThat(picture.caption()).isEqualTo("Розпорядження №35 на 19.10.2026");
        assertThat(picture.fileName()).isEqualTo("rozporiadzhennia-35-2026-10-19.png");
        assertThat(picture.png()).startsWith(new byte[] {(byte) 0x89, 'P', 'N', 'G'});
        // текст із рядками групи йде перед зображенням
        assertThat(telegram.lastSentTo(CHAT_4KI1).messageId()).isLessThan(picture.messageId());

        assertThat(telegram.lastSentTo(NEPYIVODA).text()).startsWith("📢 <b>Ваші зміни</b> на понеділок, 19 жовтня")
                .contains("<b>4КІ1, 2 пара</b>");
        assertThat(telegram.lastSentTo(KRENTSIN).text()).contains("<b>4КІ1, 2 пара</b>", "<b>4КІ2, 4 пара</b>");

        assertThat(telegram.lastSentTo(OWNER_CHAT).text()).startsWith("📄 <b>Опубліковано розпорядження №35</b>")
                .contains("Надіслано: 2 чатам груп, 2 викладачам")
                .contains("⚠️ Без Telegram: Крисак Л.");
        assertThat(telegram.photosTo(OWNER_CHAT)).hasSize(1);
        // одна конвертація на всіх: решта бере зображення з кешу
        assertThat(pdfConverter.conversions()).isEqualTo(1);

        mockMvc.perform(get("/api/notify/deliveries").param("orderId", Order35.ORDER_ID.toString()).with(admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(8))
                .andExpect(jsonPath("$.items[0].status").value("SENT"));
    }

    /**
     * №35 corrected under its number: the stored order and its documents are replaced, only 4КІ1 and its teachers
     * hear «Виправлено розпорядження №35» with the rows that changed; 4КІ2 hears nothing new.
     */
    @Test
    void correctionTellsOnlyTheRowsThatChanged() throws Exception {
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), Order35.payload()));
        worker.drain();
        int fourKi2Before = telegram.sentTo(CHAT_4KI2).size();
        int krentsinBefore = telegram.sentTo(KRENTSIN).size();

        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), Order35.corrected()));
        worker.drain();

        assertThat(telegram.lastSentTo(CHAT_4KI1).text())
                .startsWith("✏️ <b>4КІ1</b> · Виправлено розпорядження №35")
                .contains("ауд. 12", "<b>3 пара</b>: аудиторія <b>12</b>", "Більше не діє");
        assertThat(telegram.photosTo(CHAT_4KI1)).last()
                .satisfies(photo -> assertThat(photo.caption()).isEqualTo("Розпорядження №35 (виправлене) на 19.10.2026"));
        assertThat(telegram.sentTo(CHAT_4KI2)).hasSize(fourKi2Before);
        assertThat(telegram.lastSentTo(NEPYIVODA).text())
                .startsWith("✏️ <b>Ваші зміни у виправленому розпорядженні №35</b>");
        assertThat(telegram.sentTo(KRENTSIN)).hasSize(krentsinBefore + 1);
        assertThat(telegram.lastSentTo(OWNER_CHAT).text())
                .startsWith("📄 <b>Опубліковано виправлене розпорядження №35</b>");

        assertThat(jdbc.queryForObject("select count(*) from published_order", Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("select payload->>'revision' from published_order where order_id = ?",
                String.class, Order35.ORDER_ID)).isEqualTo("2");
        byte[] docx = mockMvc.perform(get("/api/documents/orders/" + Order35.ORDER_ID + ".docx"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        try (XWPFDocument document = new XWPFDocument(new ByteArrayInputStream(docx))) {
            assertThat(document.getParagraphs().getFirst().getText()).isEqualTo("РОЗПОРЯДЖЕННЯ №35");
            assertThat(document.getTables().getFirst().getText()).contains("12");
        }
    }

    /**
     * core's outbox may re-send the first publication after the correction (or a DLQ replay brings it): the stored
     * order stays the corrected one. 4КІ1 and its teacher heard the correction already; 4КІ2 and Кренцін have rows
     * the correction did not name, so they get them now — the rows of the corrected order.
     */
    @Test
    void aLateFirstPublicationNeverReplacesTheCorrection() {
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), correctedPayload()));
        worker.drain();
        int fourKi1 = telegram.sentTo(CHAT_4KI1).size();
        int nepyivoda = telegram.sentTo(NEPYIVODA).size();
        int krentsin = telegram.sentTo(KRENTSIN).size();
        int admins = telegram.sentTo(OWNER_CHAT).size();

        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), Order35.payload()));
        worker.drain();

        assertThat(jdbc.queryForObject("select payload->>'revision' from published_order where order_id = ?",
                String.class, Order35.ORDER_ID)).isEqualTo("2");
        assertThat(telegram.sentTo(CHAT_4KI1)).as("told by the correction").hasSize(fourKi1);
        assertThat(telegram.sentTo(NEPYIVODA)).as("told by the correction").hasSize(nepyivoda);
        assertThat(telegram.sentTo(OWNER_CHAT)).as("no second summary").hasSize(admins);
        assertThat(telegram.lastSentTo(CHAT_4KI2).text()).startsWith("📢 <b>4КІ2</b> · зміни на")
                .contains("<b>ОПЦЗ · Ганза</b>");
        assertThat(telegram.photosTo(CHAT_4KI2)).singleElement()
                .satisfies(photo -> assertThat(photo.caption()).contains("(виправлене)"));
        assertThat(telegram.sentTo(KRENTSIN)).hasSize(krentsin + 1);
        assertThat(telegram.lastSentTo(KRENTSIN).text()).startsWith("📢 <b>Ваші зміни</b>")
                .contains("<b>4КІ1, 2 пара</b>", "ауд. 12", "<b>4КІ2, 4 пара</b>");
    }

    /**
     * Revision 3 overtook revision 2, which took 4КІ2's row out: 4КІ2 still believes in it, so the late correction
     * says that it no longer holds. What revision 3 changed again is not told in its old form.
     */
    @Test
    void aLateCorrectionTellsOnlyWhatStillHolds() {
        OrderPayload first = Order35.payload();
        OrderPayload.Item ki2 = first.items().stream().filter(row -> "4КІ2".equals(row.groupCode())).findFirst()
                .orElseThrow();
        OrderPayload.Item ki1 = first.items().stream().filter(row -> "4КІ1".equals(row.groupCode())).findFirst()
                .orElseThrow();
        OrderPayload.Item room12 = Order35.row("4КІ1", "2", OrderRowType.REPLACEMENT, "СТП", "Кренцін", "Зв.зам.",
                "НДКС", "Непийвода", "12", Order35.CHANGE_4KI1);
        OrderPayload.Item room14 = Order35.row("4КІ1", "2", OrderRowType.REPLACEMENT, "СТП", "Кренцін", "Зв.зам.",
                "НДКС", "Непийвода", "14", Order35.CHANGE_4KI1);
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), first));
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()),
                revision(first, 3, List.of(room14), List.of(room14), List.of(room12))));
        worker.drain();
        int nepyivoda = telegram.sentTo(NEPYIVODA).size();

        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()),
                revision(first, 2, List.of(room12), List.of(room12), List.of(ki1, ki2))));
        worker.drain();

        assertThat(jdbc.queryForObject("select payload->>'revision' from published_order where order_id = ?",
                String.class, Order35.ORDER_ID)).isEqualTo("3");
        assertThat(telegram.lastSentTo(CHAT_4KI2).text()).startsWith("✏️ <b>4КІ2</b> · Виправлено розпорядження №35")
                .contains("Більше не діє", "ОПЦЗ");
        assertThat(telegram.sentTo(NEPYIVODA)).hasSize(nepyivoda + 1);
        assertThat(telegram.lastSentTo(NEPYIVODA).text()).contains("Більше не діє", "ауд. 6")
                .doesNotContain("ауд. 12");
    }

    /** A teacher whose lesson only moved to another room hears about it; the order itself names no teacher there. */
    @Test
    void theTeacherOfARoomChangeHearsAboutTheNewRoom() {
        OrderPayload base = Order35.payload();
        OrderPayload.Item room = new OrderPayload.Item(UUID.randomUUID(), "4КІ1", "3", OrderRowType.ROOM_CHANGE, null,
                null, null, null, null, "12", UUID.randomUUID(), "Непийвода");
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()),
                new OrderPayload(base.id(), base.number(), base.date(), base.kind(), null, base.status(), base.title(),
                        base.weekdayLabel(), base.parityLabel(), List.of(), List.of(room), base.notes(),
                        base.signatoryPosition(), base.signatoryName(), base.semesterName(), base.affectedGroups(),
                        base.affectedTeachers())));
        worker.drain();

        assertThat(telegram.lastSentTo(NEPYIVODA).text()).startsWith("📢 <b>Ваші зміни</b> на понеділок, 19 жовтня")
                .contains("🚪 <b>4КІ1, 3 пара</b>: нова аудиторія <b>12</b>");
    }

    /** A saved file is asked for again every time: after a correction the old ETag brings the new paper. */
    @Test
    void afterACorrectionTheOldFileIsNotReused() throws Exception {
        String docx = "/api/documents/orders/" + Order35.ORDER_ID + ".docx";
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), Order35.payload()));
        String etag = mockMvc.perform(get(docx)).andExpect(status().isOk()).andReturn().getResponse()
                .getHeader(HttpHeaders.ETAG);
        mockMvc.perform(get(docx).header(HttpHeaders.IF_NONE_MATCH, etag))
                .andExpect(status().isNotModified())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-cache, public"));

        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), Order35.corrected()));

        mockMvc.perform(get(docx).header(HttpHeaders.IF_NONE_MATCH, etag))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-cache, public"));
    }

    @Test
    void theSameEventTwiceIsHandledOnce() {
        OrderPublished event = new OrderPublished(EventEnvelope.create(Clock.systemUTC()), Order35.payload());
        handlers.handle(event);
        handlers.handle(event);
        worker.drain();
        assertThat(telegram.sentTo(CHAT_4KI1)).hasSize(1);
        assertThat(jdbc.queryForObject("select count(*) from outbound_message", Integer.class)).isEqualTo(8);
    }

    @Test
    void publishedOrderDocumentsArePublicAndCached() throws Exception {
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), Order35.payload()));
        String base = "/api/documents/orders/" + Order35.ORDER_ID;

        byte[] docx = mockMvc.perform(get(base + ".docx"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE,
                        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION,
                        containsString("attachment; filename=\"rozporiadzhennia-35-2026-10-19.docx\"")))
                .andReturn().getResponse().getContentAsByteArray();
        try (XWPFDocument document = new XWPFDocument(new ByteArrayInputStream(docx))) {
            assertThat(document.getParagraphs().getFirst().getText()).isEqualTo("РОЗПОРЯДЖЕННЯ №35");
        }

        String etag = mockMvc.perform(get(base + ".png"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE, MediaType.IMAGE_PNG_VALUE))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-cache, public"))
                .andReturn().getResponse().getHeader(HttpHeaders.ETAG);
        mockMvc.perform(get(base + ".png").header(HttpHeaders.IF_NONE_MATCH, etag))
                .andExpect(status().isNotModified());
        mockMvc.perform(get(base + ".pdf")).andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_PDF_VALUE));
        assertThat(pdfConverter.conversions()).isEqualTo(1);

        mockMvc.perform(get("/api/documents/orders/" + UUID.randomUUID() + ".pdf"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").value("Розпорядження не знайдено або ще не опубліковано."));
        mockMvc.perform(get(base + ".txt")).andExpect(status().isNotFound());
    }

    @Test
    void draftsAreRenderedOnlyForAdmins() throws Exception {
        String draft = json.writeValueAsString(Order35.payload(OrderStatus.DRAFT, null));
        mockMvc.perform(post("/api/documents/orders/render").param("format", "docx").with(admin())
                        .contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION,
                        containsString("rozporiadzhennia-chernetka-2026-10-19.docx")))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));
        mockMvc.perform(post("/api/documents/orders/render").param("format", "png").with(admin())
                        .contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE, MediaType.IMAGE_PNG_VALUE));
        mockMvc.perform(post("/api/documents/orders/render").param("format", "bmp").with(admin())
                        .contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("format"));
        mockMvc.perform(post("/api/documents/orders/render").with(teacher("teacher-token"))
                        .contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/documents/orders/render").with(admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"number\":1}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void withoutLibreOfficeOrdersGoOutAsTextAndPdfIsUnavailable() throws Exception {
        pdfConverter.setAvailable(false);
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), Order35.payload()));
        worker.drain();
        assertThat(telegram.sentTo(CHAT_4KI1)).hasSize(1);
        assertThat(telegram.photosTo(CHAT_4KI1)).isEmpty();
        assertThat(telegram.lastSentTo(OWNER_CHAT).text()).contains("Зображення не надсилалося");
        assertThat(telegram.lastSentTo(CHAT_4KI1).text()).as("no picture, no promise of one")
                .doesNotContain("на зображенні");

        mockMvc.perform(get("/api/documents/orders/" + Order35.ORDER_ID + ".pdf"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.title").value("Конвертер PDF недоступний"));
        mockMvc.perform(get("/api/documents/orders/" + Order35.ORDER_ID + ".docx")).andExpect(status().isOk());
    }

    @Test
    void amendmentNamesItsMainOrder() throws Exception {
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), Order35.payload()));
        UUID amendmentId = UUID.randomUUID();
        OrderPayload amendment = new OrderPayload(amendmentId, 36, Order35.DATE, OrderKind.AMENDMENT,
                Order35.ORDER_ID, OrderStatus.PUBLISHED, null, "ПОНЕДІЛОК", "ЗНАМЕННИК",
                List.of(Order35.row("1КІ1", "3", OrderRowType.REPLACEMENT, "Матем.", "Вихристюк", "Відп.", "Фізика",
                        "Бевз", "212", null)), List.of(), List.of(), "Заступник директора з НР", "Микола ПОЛІЩУК",
                "I семестр 2026/2027", List.of(), List.of());
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), amendment));

        byte[] docx = mockMvc.perform(get("/api/documents/orders/" + amendmentId + ".docx"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION,
                        containsString("dopovnennia-36-2026-10-19.docx")))
                .andReturn().getResponse().getContentAsByteArray();
        try (XWPFDocument document = new XWPFDocument(new ByteArrayInputStream(docx))) {
            assertThat(document.getParagraphs()).extracting(XWPFParagraph::getText)
                    .startsWith("ДОПОВНЕННЯ №36", "до розпорядження №35");
        }
    }

    /**
     * Group chats are visitors (owner rule): an order dated before core's public history window (today 19.10, visitors
     * see from 12.10) — back-filled or amended later — reaches teachers and admins but no group chat. The window is
     * read before the event's transaction.
     */
    @Test
    void anOrderBeforeThePublicWindowSkipsGroupChats() {
        OrderPayload friday = dated(LocalDate.of(2026, 10, 9));
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), friday));
        worker.drain();

        assertThat(telegram.sentTo(CHAT_4KI1)).isEmpty();
        assertThat(telegram.photosTo(CHAT_4KI1)).isEmpty();
        assertThat(telegram.sentTo(CHAT_4KI2)).isEmpty();
        assertThat(telegram.lastSentTo(NEPYIVODA).text()).startsWith("📢 <b>Ваші зміни</b>").contains("9 жовтня");
        assertThat(telegram.lastSentTo(KRENTSIN).text()).contains("<b>4КІ1, 2 пара</b>");
        assertThat(telegram.lastSentTo(OWNER_CHAT).text())
                .contains("Надіслано: 0 чатам груп, 2 викладачам")
                .contains("Чатам груп не надсилалося");
        assertThat(telegram.photosTo(OWNER_CHAT)).hasSize(1);
        assertThat(core.metaCalls()).isPositive();
        assertThat(core.metaCallsInTransaction()).isZero();
    }

    /** The first day of the window, like the documents' day rule, still goes to the group chats. */
    @Test
    void anOrderOfTheFirstDayOfTheWindowReachesGroupChats() {
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), dated(LocalDate.of(2026, 10, 12))));
        worker.drain();

        assertThat(telegram.lastSentTo(CHAT_4KI1).text()).startsWith("📢 <b>4КІ1</b> · зміни на понеділок, 12 жовтня");
        assertThat(telegram.photosTo(CHAT_4KI1)).hasSize(1);
        assertThat(telegram.lastSentTo(OWNER_CHAT).text()).doesNotContain("Чатам груп не надсилалося");
    }

    /** core unreachable: the window is unknown and the order goes out as before (fail open). */
    @Test
    void anOrderBeforeThePublicWindowGoesOutAsBeforeWhenCoreIsDown() {
        core.setUnavailable(true);

        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), dated(LocalDate.of(2026, 10, 9))));
        worker.drain();

        assertThat(telegram.lastSentTo(CHAT_4KI1).text()).startsWith("📢 <b>4КІ1</b> · зміни на").contains("9 жовтня");
        assertThat(telegram.lastSentTo(OWNER_CHAT).text()).contains("Надіслано: 2 чатам груп");
    }

    /** Today's order (and later) never reads core's meta. */
    @Test
    void todaysOrderNeedsNoWindow() {
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), Order35.payload()));

        assertThat(core.metaCalls()).isZero();
    }

    @Test
    void draftEventsAreNeverPublished() throws Exception {
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()),
                Order35.payload(OrderStatus.DRAFT, null)));
        worker.drain();
        assertThat(telegram.messageCount()).isZero();
        mockMvc.perform(get("/api/documents/orders/" + Order35.ORDER_ID + ".docx")).andExpect(status().isNotFound());
    }

    /** {@link Order35#corrected()} with the changed row in the order's own rows too (the fixture keeps the old one). */
    private static OrderPayload correctedPayload() {
        OrderPayload order = Order35.corrected();
        OrderPayload.Item before = order.correction().removed().getFirst();
        OrderPayload.Item moved = order.correction().added().getFirst();
        List<OrderPayload.Item> rows = order.items().stream().map(row -> row.equals(before) ? moved : row).toList();
        return new OrderPayload(order.id(), order.number(), order.date(), order.kind(), null, order.status(),
                order.title(), order.weekdayLabel(), order.parityLabel(), rows, order.roomChanges(), order.notes(),
                order.signatoryPosition(), order.signatoryName(), order.semesterName(), order.affectedGroups(),
                order.affectedTeachers(), order.revision(), order.correction());
    }

    /** №35 corrected as {@code revision}: only {@code rows} are left in it, its groups and teachers stay affected. */
    private static OrderPayload revision(OrderPayload order, int revision, List<OrderPayload.Item> rows,
                                         List<OrderPayload.Item> added, List<OrderPayload.Item> removed) {
        return new OrderPayload(order.id(), order.number(), order.date(), order.kind(), null, order.status(),
                order.title(), order.weekdayLabel(), order.parityLabel(), rows, List.of(), order.notes(),
                order.signatoryPosition(), order.signatoryName(), order.semesterName(), order.affectedGroups(),
                order.affectedTeachers(), revision, new OrderPayload.Correction(added, removed));
    }

    /** Order №35's rows and recipients, dated {@code date}. */
    private static OrderPayload dated(LocalDate date) {
        OrderPayload order = Order35.payload();
        return new OrderPayload(UUID.randomUUID(), 30, date, order.kind(), null, order.status(), "РОЗПОРЯДЖЕННЯ №30",
                order.weekdayLabel(), order.parityLabel(), order.items(), order.roomChanges(), order.notes(),
                order.signatoryPosition(), order.signatoryName(), order.semesterName(), order.affectedGroups(),
                order.affectedTeachers());
    }
}
