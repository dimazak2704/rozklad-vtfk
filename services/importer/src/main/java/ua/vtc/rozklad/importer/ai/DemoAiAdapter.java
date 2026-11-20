package ua.vtc.rozklad.importer.ai;

import java.util.Collections;
import java.util.EnumMap;
import java.util.Map;

/**
 * The stand's AI without an API key (ROADMAP §5.7, DEC-35): every assist purpose answers with the same sample from
 * {@code classpath:ai-demo/<PURPOSE>.json} (synthetic, valid against the purpose's schema), whatever the input. The
 * web labels such answers «Демо-ШІ». Usage rows are written with provider {@code demo}, model {@value #MODEL},
 * no tokens and cost 0. Import purposes (orders, curricula, absence texts) are not answered: they would turn sample
 * data into real imports, so {@link #available()} is {@code false} and those paths stay rule-based.
 */
public class DemoAiAdapter implements AiExtractionPort {

    public static final String MODEL = "demo";
    static final String FOLDER = "ai-demo";

    private final Map<AiPurpose, String> answers;

    /** Loads every assist purpose's sample; a missing file stops the start. */
    public DemoAiAdapter() {
        Map<AiPurpose, String> loaded = new EnumMap<>(AiPurpose.class);
        for (AiPurpose purpose : AiPurpose.values()) {
            if (!purpose.assist()) {
                continue;
            }
            String json = ClasspathAnswers.read(FOLDER, purpose).orElseThrow(() -> new IllegalStateException(
                    "Demo AI answer is missing: classpath:" + ClasspathAnswers.path(FOLDER, purpose)));
            loaded.put(purpose, json.strip());
        }
        this.answers = Collections.unmodifiableMap(loaded);
    }

    @Override
    public AiResponse complete(AiRequest request) {
        String answer = answers.get(request.purpose());
        if (answer == null) {
            throw new AiUnavailableException(DisabledAiAdapter.MESSAGE);
        }
        return new AiResponse(answer, MODEL, 0, 0, AiResponse.Stop.COMPLETE);
    }

    @Override
    public boolean available() {
        return false;
    }

    @Override
    public boolean available(AiPurpose purpose) {
        return answers.containsKey(purpose);
    }

    @Override
    public AiProvider provider() {
        return AiProvider.DEMO;
    }
}
