package ua.vtc.rozklad.importer.ai;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;

/**
 * Deterministic {@link AiExtractionPort} for tests ({@code app.ai.provider=fake}): answers are
 * scripted per purpose and returned in order; without a scripted answer the prepared file
 * {@code classpath:ai-fake/<PURPOSE>.json} (test resources) answers with {@value #FILE_INPUT_TOKENS} input and
 * {@value #FILE_OUTPUT_TOKENS} output tokens; without either the call fails loudly instead of inventing data.
 * Every request is recorded for assertions.
 */
public class FakeAiAdapter implements AiExtractionPort {

    public static final String MODEL = "fake-model";
    public static final long FILE_INPUT_TOKENS = 100;
    public static final long FILE_OUTPUT_TOKENS = 50;
    static final String FOLDER = "ai-fake";

    private final Map<AiPurpose, Deque<AiResponse>> scripted = new EnumMap<>(AiPurpose.class);
    private final List<AiRequest> requests = new ArrayList<>();

    /** Scripts a complete answer with the given JSON and token usage. */
    public synchronized FakeAiAdapter reply(AiPurpose purpose, String json, long inputTokens, long outputTokens) {
        return reply(purpose, new AiResponse(json, MODEL, inputTokens, outputTokens, AiResponse.Stop.COMPLETE));
    }

    public synchronized FakeAiAdapter reply(AiPurpose purpose, AiResponse response) {
        scripted.computeIfAbsent(purpose, key -> new ArrayDeque<>()).add(response);
        return this;
    }

    public synchronized List<AiRequest> requests() {
        return List.copyOf(requests);
    }

    public synchronized void reset() {
        scripted.clear();
        requests.clear();
    }

    @Override
    public synchronized AiResponse complete(AiRequest request) {
        requests.add(request);
        Deque<AiResponse> answers = scripted.get(request.purpose());
        if (answers != null && !answers.isEmpty()) {
            return answers.poll();
        }
        return ClasspathAnswers.read(FOLDER, request.purpose())
                .map(json -> new AiResponse(json.strip(), MODEL, FILE_INPUT_TOKENS, FILE_OUTPUT_TOKENS,
                        AiResponse.Stop.COMPLETE))
                .orElseThrow(() -> new AiUnavailableException(
                        "Тестовий адаптер ШІ: немає підготовленої відповіді для " + request.purpose() + "."));
    }

    @Override
    public boolean available() {
        return true;
    }

    @Override
    public AiProvider provider() {
        return AiProvider.FAKE;
    }
}
