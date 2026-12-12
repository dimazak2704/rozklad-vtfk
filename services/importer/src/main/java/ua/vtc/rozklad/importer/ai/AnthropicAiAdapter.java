package ua.vtc.rozklad.importer.ai;

import com.anthropic.client.AnthropicClient;
import com.anthropic.core.JsonValue;
import com.anthropic.errors.AnthropicIoException;
import com.anthropic.errors.AnthropicServiceException;
import com.anthropic.models.beta.AnthropicBeta;
import com.anthropic.models.beta.messages.BetaBase64ImageSource;
import com.anthropic.models.beta.messages.BetaBase64PdfSource;
import com.anthropic.models.beta.messages.BetaCacheControlEphemeral;
import com.anthropic.models.beta.messages.BetaContentBlock;
import com.anthropic.models.beta.messages.BetaContentBlockParam;
import com.anthropic.models.beta.messages.BetaImageBlockParam;
import com.anthropic.models.beta.messages.BetaJsonOutputFormat;
import com.anthropic.models.beta.messages.BetaMessage;
import com.anthropic.models.beta.messages.BetaOutputConfig;
import com.anthropic.models.beta.messages.BetaRequestDocumentBlock;
import com.anthropic.models.beta.messages.BetaStopReason;
import com.anthropic.models.beta.messages.BetaTextBlockParam;
import com.anthropic.models.beta.messages.BetaUsage;
import com.anthropic.models.beta.messages.MessageCreateParams;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * {@link AiExtractionPort} over the official Anthropic Java SDK (beta Messages endpoint, D-F4): structured outputs
 * ({@code output_config.format} = JSON schema) and an explicit effort level; thinking is left at the model default
 * (adaptive); no prefill and no forced tool choice. The system prompt is one stable block with {@code cache_control},
 * so the volatile payload in the user message comes after the cached prefix. Requests flagged
 * {@link AiRequest#serverFallback()} carry the server-side refusal fallback ({@code fallbacks: "default"}, beta
 * {@code server-side-fallback-2026-07-01}). Documents go as base64 PDF/image blocks before the text instruction.
 * The stop reason is checked before the content is read; only text after the last fallback switch point counts, and
 * every billed attempt ({@code usage.iterations}) is reported with its model. Nothing of the documents or the API key
 * is logged.
 * Interactive calls ({@link AiPurpose#interactive()}) are not retried: the bot's absence text gives up after the
 * short interactive timeout (the bot waits 20 s), an assist answer for core after the assist timeout (core waits
 * 30 s; the first call of a schema after a deploy is slow at the provider); document reading keeps the client's
 * long timeout. {@link #warmUp} reads the model list entries (free) once after start-up.
 */
public class AnthropicAiAdapter implements AiExtractionPort {

    private static final Logger log = LoggerFactory.getLogger(AnthropicAiAdapter.class);

    /** The warm-up request must not hold anything up for long. */
    static final Duration WARM_UP_TIMEOUT = Duration.ofSeconds(10);

    private final AnthropicClient client;
    private final AnthropicClient interactiveClient;
    private final AnthropicClient assistClient;
    private final AnthropicClient documentClient;

    public AnthropicAiAdapter(AnthropicClient client) {
        this(client, ua.vtc.rozklad.importer.config.AiProperties.DEFAULT_INTERACTIVE_TIMEOUT);
    }

    /** One short timeout for every interactive call, the bot's and core's (tests, the eval). */
    public AnthropicAiAdapter(AnthropicClient client, Duration interactiveTimeout) {
        this(client, interactiveTimeout, interactiveTimeout);
    }

    public AnthropicAiAdapter(AnthropicClient client, Duration interactiveTimeout, Duration assistTimeout) {
        this.client = client;
        // той самий пул з'єднань, інші тайм-аут і кількість повторів
        this.interactiveClient = client.withOptions(options -> options.timeout(interactiveTimeout).maxRetries(0));
        this.assistClient = client.withOptions(options -> options.timeout(assistTimeout).maxRetries(0));
        // документ без повторів: повтор після тайм-ауту — ще один оплачений прогін до max_tokens, якого бюджет
        // не бачить (кожна втрачена спроба записується як FAILED з оцінкою, див. AiCallLostException)
        this.documentClient = client.withOptions(options -> options.maxRetries(0));
    }

    @Override
    public boolean available() {
        return true;
    }

    @Override
    public AiProvider provider() {
        return AiProvider.ANTHROPIC;
    }

    @Override
    public AiResponse complete(AiRequest request) {
        BetaMessage message;
        try {
            message = clientFor(request).beta().messages().create(params(request));
        } catch (AnthropicServiceException e) {
            throw translate(request, e);
        } catch (AnthropicIoException e) {
            log.warn("AI call {} failed with a network error: {}", request.purpose(), e.toString());
            throw new AiCallLostException("Сервіс ШІ недоступний (мережева помилка). Спробуйте пізніше.", e);
        }
        return response(message);
    }

    @Override
    public void warmUp(java.util.Collection<String> models) {
        for (String model : new java.util.TreeSet<>(models)) {
            long started = System.nanoTime();
            try {
                // Models API безкоштовний: прогріває з'єднання, TLS і класи SDK без оплачуваного виклику
                client.models().withOptions(options -> options.timeout(WARM_UP_TIMEOUT).maxRetries(0)).retrieve(model);
                log.info("AI warm-up: model {} reachable ({} ms)", model, (System.nanoTime() - started) / 1_000_000);
            } catch (RuntimeException e) {
                log.warn("AI warm-up for model {} failed: {}", model, e.getClass().getSimpleName());
            }
        }
    }

    AnthropicClient clientFor(AiRequest request) {
        if (request.purpose().assist()) {
            return assistClient;
        }
        if (request.purpose().interactive()) {
            return interactiveClient;
        }
        return request.documents().isEmpty() ? client : documentClient;
    }

    static MessageCreateParams params(AiRequest request) {
        List<BetaContentBlockParam> blocks = new ArrayList<>();
        Base64.Encoder base64 = Base64.getEncoder();
        for (AiDocument document : request.documents()) {
            String data = base64.encodeToString(document.content());
            if (document.pdf()) {
                blocks.add(BetaContentBlockParam.ofDocument(BetaRequestDocumentBlock.builder()
                        .source(BetaBase64PdfSource.builder().data(data).build())
                        .build()));
            } else {
                blocks.add(BetaContentBlockParam.ofImage(BetaImageBlockParam.builder()
                        .source(BetaBase64ImageSource.builder()
                                .data(data)
                                .mediaType(BetaBase64ImageSource.MediaType.of(document.mediaType()))
                                .build())
                        .build()));
            }
        }
        blocks.add(BetaContentBlockParam.ofText(BetaTextBlockParam.builder().text(request.instruction()).build()));
        BetaJsonOutputFormat.Schema.Builder schema = BetaJsonOutputFormat.Schema.builder();
        request.schema().forEach((key, value) -> schema.putAdditionalProperty(key, JsonValue.from(value)));
        MessageCreateParams.Builder builder = MessageCreateParams.builder()
                .model(request.model())
                .maxTokens(request.maxTokens())
                // стабільний системний промпт — кешований префікс; змінні дані йдуть після нього
                .systemOfBetaTextBlockParams(List.of(BetaTextBlockParam.builder()
                        .text(request.system())
                        .cacheControl(BetaCacheControlEphemeral.builder().build())
                        .build()))
                .outputConfig(BetaOutputConfig.builder()
                        .effort(BetaOutputConfig.Effort.of(request.effort()))
                        .format(BetaJsonOutputFormat.builder().schema(schema.build()).build())
                        .build())
                .addUserMessageOfContentBlockParams(blocks);
        if (request.serverFallback()) {
            builder.addBeta(AnthropicBeta.SERVER_SIDE_FALLBACK_2026_07_01).fallbacksDefault();
        }
        return builder.build();
    }

    static AiResponse response(BetaMessage message) {
        StringBuilder text = new StringBuilder();
        for (BetaContentBlock block : message.content()) {
            if (block.fallback().isPresent()) {
                // точка перемикання на резервну модель: текст до неї — від моделі, що відмовила
                text.setLength(0);
            }
            block.text().ifPresent(textBlock -> text.append(textBlock.text()));
        }
        String model = message.model().asString();
        return AiResponse.of(text.toString(), model, stop(message.stopReason().orElse(null)),
                attempts(model, message.usage()));
    }

    static AiResponse.Stop stop(BetaStopReason reason) {
        if (BetaStopReason.END_TURN.equals(reason) || BetaStopReason.STOP_SEQUENCE.equals(reason)) {
            return AiResponse.Stop.COMPLETE;
        }
        if (BetaStopReason.REFUSAL.equals(reason)) {
            return AiResponse.Stop.REFUSED;
        }
        if (BetaStopReason.MAX_TOKENS.equals(reason) || BetaStopReason.MODEL_CONTEXT_WINDOW_EXCEEDED.equals(reason)) {
            return AiResponse.Stop.TRUNCATED;
        }
        return AiResponse.Stop.UNEXPECTED;
    }

    /** Every billed attempt: {@code usage.iterations} when the API reports them, else the top-level usage. */
    static List<AiResponse.Attempt> attempts(String servedBy, BetaUsage usage) {
        List<AiResponse.Attempt> attempts = new ArrayList<>();
        for (BetaUsage.Iteration iteration : usage.iterations().orElse(List.of())) {
            if (iteration.isCompaction()) {
                continue;
            }
            String model = iteration.model().map(m -> m.asString()).orElse(servedBy);
            attempts.add(new AiResponse.Attempt(model, iteration.inputTokens(), iteration.cacheCreationInputTokens(),
                    iteration.cacheReadInputTokens(), iteration.outputTokens()));
        }
        if (attempts.isEmpty()) {
            attempts.add(new AiResponse.Attempt(servedBy, usage.inputTokens(),
                    usage.cacheCreationInputTokens().orElse(0L), usage.cacheReadInputTokens().orElse(0L),
                    usage.outputTokens()));
        }
        return attempts;
    }

    private static RuntimeException translate(AiRequest request, AnthropicServiceException e) {
        int status = e.statusCode();
        log.warn("AI call {} on {} failed: HTTP {} {} (request id {})", request.purpose(), request.model(), status,
                e.apiMessage().orElse(""), e.requestId().orElse("-"));
        if (status == 429 || status == 529 || status >= 500) {
            return new AiUnavailableException("Сервіс ШІ перевантажений або тимчасово недоступний. Спробуйте пізніше.", e);
        }
        if (status == 401 || status == 403) {
            return new AiUnavailableException("Ключ доступу до ШІ недійсний або не має прав. Зверніться до адміністратора.", e);
        }
        if (status == 413) {
            return new AiExtractionException("Файл завеликий для розпізнавання ШІ — зменште його розмір.", e);
        }
        if (status == 400 && aboutTheDocument(e.apiMessage().orElse(""))) {
            return new AiExtractionException("Сервіс ШІ не зміг прочитати цей файл. Перевірте, що він відкривається і "
                    + "читається, збережіть його ще раз (JPEG, PNG або PDF) або внесіть дані вручну.", e);
        }
        // інші відмови — налаштування сервісу (модель, параметри): адміністратору, подробиці в журналі
        return new AiExtractionException("Сервіс ШІ не прийняв запит через налаштування розпізнавання. Повідомте "
                + "адміністратора системи — подробиці записано в журнал імпорту.", e);
    }

    /** The API names the image or the PDF as the rejected part of the request. */
    static boolean aboutTheDocument(String apiMessage) {
        String message = apiMessage.toLowerCase(java.util.Locale.ROOT);
        return message.contains("image") || message.contains("pdf") || message.contains("document");
    }
}
