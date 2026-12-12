package ua.vtc.rozklad.importer.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.importer.config.AiProperties;

class AiExtractionServiceTest {

    private static final UUID JOB = UUID.fromString("00000000-0000-4000-8000-0000000000aa");

    private final FakeAiAdapter fake = new FakeAiAdapter();
    private final AiUsageService usage = mock(AiUsageService.class);
    private AiExtractionService service;

    @BeforeEach
    void setUp() {
        AiProperties properties = new AiProperties("", "fake", null, "claude-haiku-5-5", "claude-sonnet-5-5",
                new BigDecimal("2.00"), Duration.ofSeconds(60), 2, "low", "medium", 16000,
                Map.of(), new AiProperties.ModelPrice(BigDecimal.TEN, BigDecimal.TEN, null, null, null), null, false);
        when(usage.record(any(), any(), any(), any(AiResponse.class), any(), any()))
                .thenAnswer(call -> new AiCallInfo(call.getArgument(2), call.<AiResponse>getArgument(3).inputTokens(),
                        call.<AiResponse>getArgument(3).outputTokens(), new BigDecimal("0.010000")));
        service = new AiExtractionService(fake, usage, properties, JsonMapper.builder().build());
    }

    @Test
    void visionCallUsesVisionModelSchemaAndRecordsUsage() {
        fake.reply(AiPurpose.ORDER_DOCUMENT, "{\"number\":35,\"kind\":\"ORDER\",\"rows\":[],\"notes\":[],\"warnings\":[]}",
                1500, 400);

        AiResult<AiExtractions.OrderExtraction> result = service.extractOrder(
                List.of(new AiDocument("image/jpeg", image("jpg", 40, 30))), JOB);

        assertThat(result.value().number()).isEqualTo(35);
        assertThat(result.call().inputTokens()).isEqualTo(1500);
        AiRequest request = fake.requests().getFirst();
        assertThat(request.model()).isEqualTo("claude-sonnet-5-5");
        assertThat(request.effort()).isEqualTo("medium");
        assertThat(request.schema()).containsEntry("additionalProperties", false).containsKey("properties");
        assertThat(request.system()).contains("не вигадуй");
        verify(usage).record(eq(AiPurpose.ORDER_DOCUMENT), eq(AiProvider.FAKE), eq(FakeAiAdapter.MODEL), tokens(1500, 400), eq(AiUsageRecord.Outcome.SUCCESS), eq(JOB));
    }

    @Test
    void textCallUsesTextModelAndPutsTheMessageInsideTags() {
        fake.reply(AiPurpose.ABSENCE_TEXT, """
                {"dateFrom":"2026-11-09","dateTo":"2026-11-09","pairs":null,"reasonCategory":"SICK_LEAVE",
                 "confidence":0.9,"clarification":null}""", 300, 60);

        var result = service.parseAbsence("у понеділок на лікарняному", LocalDate.of(2026, 11, 7));

        assertThat(result.value().dateFrom()).isEqualTo(LocalDate.of(2026, 11, 9));
        AiRequest request = fake.requests().getFirst();
        assertThat(request.model()).isEqualTo("claude-haiku-5-5");
        assertThat(request.effort()).isEqualTo("low");
        assertThat(request.documents()).isEmpty();
        assertThat(request.instruction()).contains("<message>\nу понеділок на лікарняному\n</message>").contains("2026-11-07");
    }

    @Test
    void refusalIsRecordedAndReported() {
        fake.reply(AiPurpose.ORDER_DOCUMENT, new AiResponse("", "claude-sonnet-5-5", 1200, 0, AiResponse.Stop.REFUSED));

        assertThatThrownBy(() -> service.extractOrder(List.of(new AiDocument("image/png", image("png", 40, 30))), JOB))
                .isInstanceOf(AiExtractionException.class)
                .hasMessageContaining("відмовилася");
        verify(usage).record(eq(AiPurpose.ORDER_DOCUMENT), eq(AiProvider.FAKE), eq("claude-sonnet-5-5"), tokens(1200, 0), eq(AiUsageRecord.Outcome.REFUSED), eq(JOB));
    }

    @Test
    void cutOffAndInvalidJsonAreFailuresWithUsage() {
        fake.reply(AiPurpose.CURRICULUM, new AiResponse("{\"semester\":7,\"rows\":[", "m", 9000, 16000,
                AiResponse.Stop.TRUNCATED));
        fake.reply(AiPurpose.CURRICULUM, "це не json", 9000, 100);
        List<AiDocument> pdf = List.of(new AiDocument(AiDocument.PDF, pdf()));

        assertThatThrownBy(() -> service.extractCurriculum(pdf, null, 7, JOB)).hasMessageContaining("обрізано");
        assertThatThrownBy(() -> service.extractCurriculum(pdf, null, 7, JOB)).hasMessageContaining("неочікуваному форматі");
        verify(usage).record(eq(AiPurpose.CURRICULUM), eq(AiProvider.FAKE), eq("m"), tokens(9000, 16000), eq(AiUsageRecord.Outcome.TRUNCATED), eq(JOB));
        verify(usage).record(eq(AiPurpose.CURRICULUM), eq(AiProvider.FAKE), any(), tokens(9000, 100), eq(AiUsageRecord.Outcome.INVALID), eq(JOB));
    }

    /** A call without an answer may still be billed to max_tokens: the budget counts it as FAILED. */
    @Test
    void aCallLostToATimeoutIsChargedPessimistically() {
        AiExtractionPort lost = mock(AiExtractionPort.class);
        when(lost.available()).thenReturn(true);
        when(lost.available(any(AiPurpose.class))).thenReturn(true);
        when(lost.provider()).thenReturn(AiProvider.ANTHROPIC);
        when(lost.complete(any())).thenThrow(new AiCallLostException("тайм-аут", new RuntimeException()));
        AiExtractionService withLost = new AiExtractionService(lost, usage, new AiProperties("", "fake", null,
                "claude-haiku-5-5", "claude-sonnet-5-5", new BigDecimal("2.00"), Duration.ofSeconds(60), 2, "low",
                "medium", 16000, Map.of(), new AiProperties.ModelPrice(BigDecimal.TEN, BigDecimal.TEN, null, null,
                null), null, false), JsonMapper.builder().build());

        assertThatThrownBy(() -> withLost.extractOrder(List.of(new AiDocument("image/jpeg", image("jpg", 40, 30))),
                JOB)).isInstanceOf(AiCallLostException.class);

        verify(usage).recordLost(eq(AiPurpose.ORDER_DOCUMENT), eq(AiProvider.ANTHROPIC), eq("claude-sonnet-5-5"),
                org.mockito.ArgumentMatchers.longThat(tokens -> tokens >= AiExtractionService.TOKENS_PER_DOCUMENT),
                eq(16000L), eq(JOB));
    }

    @Test
    void aRefusedCallOfTheProviderIsNotCharged() {
        AiExtractionPort down = mock(AiExtractionPort.class);
        when(down.available()).thenReturn(true);
        when(down.available(any(AiPurpose.class))).thenReturn(true);
        when(down.complete(any())).thenThrow(new AiUnavailableException("перевантажений"));
        AiExtractionService withDown = new AiExtractionService(down, usage, new AiProperties("", "fake", null,
                "claude-haiku-5-5", "claude-sonnet-5-5", new BigDecimal("2.00"), Duration.ofSeconds(60), 2, "low",
                "medium", 16000, Map.of(), new AiProperties.ModelPrice(BigDecimal.TEN, BigDecimal.TEN, null, null,
                null), null, false), JsonMapper.builder().build());

        assertThatThrownBy(() -> withDown.extractProgramHours("текст", JOB)).isInstanceOf(AiUnavailableException.class)
                .hasMessage("перевантажений");
        verify(usage, never()).recordLost(any(), any(), any(), anyLong(), anyLong(), any());
        verify(usage, never()).record(any(), any(), any(), any(AiResponse.class), any(), any());
    }

    @Test
    void exhaustedBudgetStopsBeforeTheCall() {
        doThrow(new AiBudgetExceededException(new BigDecimal("2.10"), new BigDecimal("2.00"))).when(usage).ensureWithinBudget();

        assertThatThrownBy(() -> service.extractProgramHours("текст", JOB)).isInstanceOf(AiBudgetExceededException.class)
                .hasMessageContaining("$2.1").hasMessageContaining("$2");
        assertThat(fake.requests()).isEmpty();
        verify(usage, never()).record(any(), any(), any(), any(AiResponse.class), any(), any());
    }

    @Test
    void disabledAdapterIsReportedAsUnavailable() {
        AiExtractionService disabled = new AiExtractionService(new DisabledAiAdapter(), usage, new AiProperties("",
                "anthropic", null, "t", "v", BigDecimal.ONE, Duration.ofSeconds(1), 0, "low", "low", 2048, Map.of(),
                new AiProperties.ModelPrice(BigDecimal.ONE, BigDecimal.ONE, null, null, null), null, false), JsonMapper.builder().build());

        assertThat(disabled.available()).isFalse();
        assertThatThrownBy(disabled::ensureCanCall).isInstanceOf(AiUnavailableException.class)
                .hasMessageContaining("ANTHROPIC_API_KEY");
    }

    @Test
    void completeChecksTheAnswerAgainstTheSchemaAndRecordsTheProvider() {
        Map<String, Object> schema = AiSchemas.object(AiSchemas.props("draft", AiSchemas.string()));
        fake.reply(AiPurpose.TEXT_DRAFT, "{\"draft\":\"Текст\"}", 200, 30);
        fake.reply(AiPurpose.TEXT_DRAFT, "{\"draft\":7}", 200, 30);

        AiResult<tools.jackson.databind.JsonNode> result = service.complete(AiPurpose.TEXT_DRAFT, "напиши", schema,
                tools.jackson.databind.JsonNode.class);

        assertThat(result.value().get("draft").stringValue()).isEqualTo("Текст");
        AiRequest request = fake.requests().getFirst();
        assertThat(request.model()).isEqualTo("claude-haiku-5-5");
        assertThat(request.effort()).isEqualTo("low");
        assertThat(request.maxTokens()).isEqualTo(16000);
        verify(usage).record(eq(AiPurpose.TEXT_DRAFT), eq(AiProvider.FAKE), eq(FakeAiAdapter.MODEL), tokens(200, 30), eq(AiUsageRecord.Outcome.SUCCESS), eq(null));

        assertThatThrownBy(() -> service.complete(AiPurpose.TEXT_DRAFT, "напиши", schema,
                tools.jackson.databind.JsonNode.class))
                .isInstanceOf(AiExtractionException.class).hasMessageContaining("неочікуваному форматі");
        verify(usage).record(eq(AiPurpose.TEXT_DRAFT), eq(AiProvider.FAKE), eq(FakeAiAdapter.MODEL), tokens(200, 30), eq(AiUsageRecord.Outcome.INVALID), eq(null));
    }

    @Test
    void completeUsesTheCallsOwnSettings() {
        fake.reply(AiPurpose.PED_COUNCIL_NARRATIVE, "{\"summary\":\"Висновок\"}", 10, 10);

        service.complete(new AiCall(AiPurpose.PED_COUNCIL_NARRATIVE, "системний", "текст",
                AiSchemas.object(AiSchemas.props("summary", AiSchemas.string())), "claude-opus-5-5", "high", 8000L),
                tools.jackson.databind.JsonNode.class);

        AiRequest request = fake.requests().getFirst();
        assertThat(request.system()).isEqualTo("системний");
        assertThat(request.model()).isEqualTo("claude-opus-5-5");
        assertThat(request.effort()).isEqualTo("high");
        assertThat(request.maxTokens()).isEqualTo(8000);
    }

    /** D-F4: the configured purpose settings win over the spec, the spec over the global text settings. */
    @Test
    void configuredPurposeSettingsWinAndPickTheServerFallback() {
        AiProperties properties = new AiProperties("", "fake", null, "claude-haiku-5-5", "claude-sonnet-5-5",
                new BigDecimal("2.00"), Duration.ofSeconds(60), 2, "low", "medium", 16000, Map.of(),
                new AiProperties.ModelPrice(BigDecimal.TEN, BigDecimal.TEN, null, null, null), null, false,
                Map.of(AiPurpose.TEXT_DRAFT, new AiProperties.PurposeSettings("claude-sonnet-5-5", "medium", null),
                        AiPurpose.PROGRAM_TOPICS, new AiProperties.PurposeSettings(null, null, 4096L)),
                null);
        AiExtractionService configured = new AiExtractionService(fake, usage, properties, JsonMapper.builder().build());
        Map<String, Object> schema = AiSchemas.object(AiSchemas.props("draft", AiSchemas.string()));
        fake.reply(AiPurpose.TEXT_DRAFT, "{\"draft\":\"Текст\"}", 10, 10);
        fake.reply(AiPurpose.PROGRAM_TOPICS, "{\"draft\":\"Текст\"}", 10, 10);
        fake.reply(AiPurpose.NL_QUERY, "{\"draft\":\"Текст\"}", 10, 10);

        configured.complete(new AiCall(AiPurpose.TEXT_DRAFT, "с", "т", schema, "claude-opus-5-5", "high", 8000L),
                tools.jackson.databind.JsonNode.class);
        configured.complete(new AiCall(AiPurpose.PROGRAM_TOPICS, "с", "т", schema, null, null, 8000L),
                tools.jackson.databind.JsonNode.class);
        configured.complete(AiPurpose.NL_QUERY, "т", schema, tools.jackson.databind.JsonNode.class);

        AiRequest draft = fake.requests().get(0);
        assertThat(draft.model()).isEqualTo("claude-sonnet-5-5");
        assertThat(draft.effort()).isEqualTo("medium");
        assertThat(draft.maxTokens()).as("not configured: the spec's cap").isEqualTo(8000);
        assertThat(draft.serverFallback()).isTrue();
        AiRequest topics = fake.requests().get(1);
        assertThat(topics.model()).isEqualTo("claude-haiku-5-5");
        assertThat(topics.effort()).isEqualTo("low");
        assertThat(topics.maxTokens()).isEqualTo(4096);
        assertThat(topics.serverFallback()).as("Haiku 5.5 has no server-side fallback").isFalse();
        assertThat(fake.requests().get(2).model()).isEqualTo("claude-haiku-5-5");
    }

    @Test
    void anotherStopReasonIsAFailureWithUsage() {
        fake.reply(AiPurpose.TEXT_DRAFT, new AiResponse("", "claude-sonnet-5-5", 300, 20, AiResponse.Stop.UNEXPECTED));

        assertThatThrownBy(() -> service.complete(AiPurpose.TEXT_DRAFT, "т",
                AiSchemas.object(AiSchemas.props("draft", AiSchemas.string())), tools.jackson.databind.JsonNode.class))
                .isInstanceOf(AiExtractionException.class).hasMessageContaining("не завершила");
        verify(usage).record(eq(AiPurpose.TEXT_DRAFT), eq(AiProvider.FAKE), eq("claude-sonnet-5-5"), tokens(300, 20),
                eq(AiUsageRecord.Outcome.INVALID), eq(null));
    }

    @Test
    void demoAnswersAssistPurposesForFreeButNeverImports() {
        AiExtractionService demo = new AiExtractionService(new DemoAiAdapter(), usage, new AiProperties("",
                "anthropic", null, "t", "v", BigDecimal.ZERO, Duration.ofSeconds(1), 0, "low", "low", 2048, Map.of(),
                new AiProperties.ModelPrice(BigDecimal.ONE, BigDecimal.ONE, null, null, null), null, true),
                JsonMapper.builder().build());
        doThrow(new AiBudgetExceededException(BigDecimal.ZERO, BigDecimal.ZERO)).when(usage).ensureWithinBudget();

        assertThat(demo.available()).isFalse();
        assertThat(demo.available(AiPurpose.TEXT_DRAFT)).isTrue();
        assertThat(demo.available(AiPurpose.ORDER_DOCUMENT)).isFalse();
        assertThatThrownBy(demo::ensureCanCall).isInstanceOf(AiUnavailableException.class);
        assertThatThrownBy(() -> demo.parseAbsence("завтра не буду", LocalDate.of(2026, 11, 7)))
                .isInstanceOf(AiUnavailableException.class);

        // бюджет 0 не зупиняє безкоштовні демо-відповіді
        var result = demo.complete(AiPurpose.TEXT_DRAFT, "напиши",
                new ua.vtc.rozklad.importer.ai.purpose.TextDraftSpec().schema(),
                tools.jackson.databind.JsonNode.class);

        assertThat(result.value().get("draft").stringValue()).startsWith("Демо-ШІ");
        verify(usage).record(eq(AiPurpose.TEXT_DRAFT), eq(AiProvider.DEMO), eq(DemoAiAdapter.MODEL), tokens(0, 0), eq(AiUsageRecord.Outcome.SUCCESS), eq(null));
    }

    private static AiResponse tokens(long input, long output) {
        return argThat(response -> response != null && response.inputTokens() == input
                && response.outputTokens() == output);
    }

    @Test
    void largePhotosAreDownscaledToJpegBelowTheApiLimit() throws Exception {
        // плавний градієнт із дрібним шумом: PNG великий, а JPEG після зменшення — компактний, як у фото
        BufferedImage image = new BufferedImage(3200, 2400, BufferedImage.TYPE_INT_RGB);
        java.util.Random random = new java.util.Random(7);
        for (int x = 0; x < image.getWidth(); x++) {
            for (int y = 0; y < image.getHeight(); y++) {
                int red = Math.min(255, x * 240 / image.getWidth() + random.nextInt(16));
                int green = Math.min(255, y * 240 / image.getHeight() + random.nextInt(16));
                int blue = 120 + random.nextInt(16);
                image.setRGB(x, y, (red << 16) | (green << 8) | blue);
            }
        }
        ByteArrayOutputStream png = new ByteArrayOutputStream();
        ImageIO.write(image, "png", png);
        assertThat(png.size()).isGreaterThan(AiDocumentPreparer.MAX_IMAGE_BYTES);

        AiDocument prepared = AiDocumentPreparer.prepare(new AiDocument("image/png", png.toByteArray()));

        assertThat(prepared.mediaType()).isEqualTo("image/jpeg");
        assertThat(prepared.size()).isLessThanOrEqualTo(AiDocumentPreparer.MAX_IMAGE_BYTES);
        BufferedImage scaled = ImageIO.read(new java.io.ByteArrayInputStream(prepared.content()));
        assertThat(Math.max(scaled.getWidth(), scaled.getHeight())).isEqualTo(2000);
    }

    /** r3-ai-imports-04: the API refuses a side over 8000 px even under 5 MB. */
    @Test
    void imagesOverTheApiSideLimitAreDownscaledEvenWhenSmallInBytes() throws Exception {
        byte[] tall = image("jpg", 600, 8400);
        assertThat(tall.length).isLessThan(AiDocumentPreparer.MAX_IMAGE_BYTES);

        AiDocument prepared = AiDocumentPreparer.prepare(new AiDocument("image/jpeg", tall));

        BufferedImage scaled = ImageIO.read(new java.io.ByteArrayInputStream(prepared.content()));
        assertThat(scaled.getHeight()).isEqualTo(AiDocumentPreparer.TARGET_SIDE);
        assertThat(scaled.getWidth()).isEqualTo(143);
    }

    @Test
    void imagesWithinTheLimitsGoUnchanged() throws Exception {
        byte[] photo = image("jpg", 1200, 900);
        assertThat(AiDocumentPreparer.prepare(new AiDocument("image/jpeg", photo)).content()).isEqualTo(photo);
    }

    /** r3-ai-imports-07: a damaged file fails before the paid call, with a plain reason. */
    @Test
    void damagedImageOrFakePdfFailsBeforeTheCall() {
        byte[] jpegHeader = java.util.Arrays.copyOf(image("jpg", 40, 30), 20);
        byte[] damagedJpeg = new byte[3000];
        new java.util.Random(3).nextBytes(damagedJpeg);
        System.arraycopy(jpegHeader, 0, damagedJpeg, 0, jpegHeader.length);
        byte[] fakePdf = new byte[3000];
        new java.util.Random(4).nextBytes(fakePdf);
        System.arraycopy("%PDF-1.4".getBytes(java.nio.charset.StandardCharsets.US_ASCII), 0, fakePdf, 0, 8);

        assertThatThrownBy(() -> service.extractOrder(List.of(new AiDocument("image/jpeg", damagedJpeg)), JOB))
                .isInstanceOf(AiExtractionException.class).hasMessage(AiDocumentPreparer.DAMAGED_IMAGE);
        assertThatThrownBy(() -> service.extractCurriculum(List.of(new AiDocument(AiDocument.PDF, fakePdf)), null, 7, JOB))
                .isInstanceOf(AiExtractionException.class).hasMessage(AiDocumentPreparer.DAMAGED_PDF);
        assertThat(fake.requests()).isEmpty();
        verify(usage, never()).record(any(), any(), any(), any(AiResponse.class), any(), any());
    }

    static byte[] image(String format, int width, int height) {
        BufferedImage image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        java.awt.Graphics2D graphics = image.createGraphics();
        graphics.setColor(java.awt.Color.WHITE);
        graphics.fillRect(0, 0, width, height);
        graphics.setColor(java.awt.Color.BLACK);
        graphics.drawLine(0, 0, width - 1, height - 1);
        graphics.dispose();
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            ImageIO.write(image, format, out);
            return out.toByteArray();
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }

    static byte[] pdf() {
        try (org.apache.pdfbox.pdmodel.PDDocument document = new org.apache.pdfbox.pdmodel.PDDocument()) {
            document.addPage(new org.apache.pdfbox.pdmodel.PDPage());
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            document.save(out);
            return out.toByteArray();
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }
}
