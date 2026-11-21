package ua.vtc.rozklad.importer.ai.purpose;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import ua.vtc.rozklad.importer.ai.AiPurpose;

/**
 * Versioned prompts of the assist purposes (D-F4), kept as resources: {@code ai-prompts/<version>/SYSTEM.md} (shared
 * rules) and {@code ai-prompts/<version>/<PURPOSE>.md} (the task). The system prompt of a purpose is the shared rules
 * followed by its task: it is byte-stable for every call of the purpose, so the API caches it, and the volatile masked
 * input goes last in the user message. A new wording is a new version folder, chosen by the eval
 * ({@code docs/diploma/AI-EVAL.md}).
 */
public final class AssistPrompts {

    /** The prompt version in production. */
    public static final String VERSION = "v3";
    static final String ROOT = "ai-prompts/";
    static final String SHARED = "SYSTEM";

    private static final Map<String, String> CACHE = new ConcurrentHashMap<>();

    private AssistPrompts() {
    }

    /** The system prompt of {@code purpose} in the production version. */
    public static String system(AiPurpose purpose) {
        return system(ROOT + VERSION, purpose);
    }

    /** The task text of {@code purpose} in the production version. */
    public static String task(AiPurpose purpose) {
        return read(ROOT + VERSION, purpose.name());
    }

    /** The shared rules followed by the task of {@code purpose}, from {@code folder} on the classpath. */
    public static String system(String folder, AiPurpose purpose) {
        return read(folder, SHARED).strip() + "\n\n" + read(folder, purpose.name()).strip() + "\n";
    }

    /**
     * One prompt file, {@code <folder>/<name>.md} (UTF-8, line endings normalised to {@code \n}).
     *
     * @throws IllegalStateException when the file is missing, so a purpose without a prompt stops the start
     */
    public static String read(String folder, String name) {
        String path = folder + "/" + name + ".md";
        return CACHE.computeIfAbsent(path, AssistPrompts::load);
    }

    private static String load(String path) {
        try (InputStream in = AssistPrompts.class.getClassLoader().getResourceAsStream(path)) {
            if (in == null) {
                throw new IllegalStateException("Missing AI prompt " + path);
            }
            String text = new String(in.readAllBytes(), StandardCharsets.UTF_8).replace("\r\n", "\n");
            if (text.isBlank()) {
                throw new IllegalStateException("Empty AI prompt " + path);
            }
            return text;
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot read " + path, e);
        }
    }
}
