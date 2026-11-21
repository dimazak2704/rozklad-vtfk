package ua.vtc.rozklad.importer.ai;

import java.util.List;
import java.util.Objects;

/**
 * The model's answer: the JSON text (structured output), the model that produced it and the token
 * usage; {@code stop} tells whether the answer is complete. {@code attempts} are the billed attempts behind the
 * answer: one normally, more when a server-side refusal fallback re-ran the request on another model; the token
 * totals are their sums.
 */
public record AiResponse(String text, String model, long inputTokens, long outputTokens, Stop stop,
                         List<Attempt> attempts) {

    public enum Stop {
        /** Finished normally. */
        COMPLETE,
        /** The model or its safety classifier declined; the text is empty or partial. */
        REFUSED,
        /** The output token cap was reached; the JSON is cut off. */
        TRUNCATED,
        /** Any other stop reason (a tool call, a paused turn): no answer to read. */
        UNEXPECTED
    }

    /**
     * One billed attempt. Input tokens are uncached input; cache writes and reads are billed at their own rates.
     */
    public record Attempt(String model, long inputTokens, long cacheWriteTokens, long cacheReadTokens,
                          long outputTokens) {

        /** All input tokens of the attempt, cached or not. */
        public long totalInputTokens() {
            return inputTokens + cacheWriteTokens + cacheReadTokens;
        }
    }

    public AiResponse {
        Objects.requireNonNull(stop, "stop");
        attempts = attempts == null || attempts.isEmpty()
                ? List.of(new Attempt(model, inputTokens, 0, 0, outputTokens))
                : List.copyOf(attempts);
    }

    /** One attempt without cache usage (test and demo answers). */
    public AiResponse(String text, String model, long inputTokens, long outputTokens, Stop stop) {
        this(text, model, inputTokens, outputTokens, stop, null);
    }

    /** An answer from its attempts; token totals are summed over them. */
    public static AiResponse of(String text, String model, Stop stop, List<Attempt> attempts) {
        long input = attempts.stream().mapToLong(Attempt::totalInputTokens).sum();
        long output = attempts.stream().mapToLong(Attempt::outputTokens).sum();
        return new AiResponse(text, model, input, output, stop, attempts);
    }
}
