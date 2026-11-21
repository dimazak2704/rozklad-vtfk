package ua.vtc.rozklad.importer.ai;

import java.math.BigDecimal;
import java.math.RoundingMode;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.importer.config.AiProperties;
import ua.vtc.rozklad.importer.config.AiProperties.ModelPrice;

/**
 * Cost estimate of a call from the configurable price table ({@code app.ai.prices}, USD per million
 * tokens). Unknown models use {@code app.ai.default-price} so the daily budget still works. Prompt-cache writes
 * (5-minute TTL) cost {@value #CACHE_WRITE_FACTOR} of the input price and reads {@value #CACHE_READ_FACTOR}, the
 * Anthropic list multipliers.
 */
@Component
public class AiPriceTable {

    private static final BigDecimal MILLION = BigDecimal.valueOf(1_000_000);
    static final String CACHE_WRITE_FACTOR = "1.25";
    static final String CACHE_READ_FACTOR = "0.10";
    private static final BigDecimal CACHE_WRITE = new BigDecimal(CACHE_WRITE_FACTOR);
    private static final BigDecimal CACHE_READ = new BigDecimal(CACHE_READ_FACTOR);

    private final AiProperties properties;

    public AiPriceTable(AiProperties properties) {
        this.properties = properties;
    }

    public BigDecimal cost(String model, long inputTokens, long outputTokens) {
        return cost(new AiResponse.Attempt(model, inputTokens, 0, 0, outputTokens));
    }

    /** Cost of all attempts of one answer, each at its own model's price. */
    public BigDecimal cost(java.util.List<AiResponse.Attempt> attempts) {
        BigDecimal total = BigDecimal.ZERO.setScale(6);
        for (AiResponse.Attempt attempt : attempts) {
            total = total.add(cost(attempt));
        }
        return total;
    }

    public BigDecimal cost(AiResponse.Attempt attempt) {
        ModelPrice price = properties.priceOf(attempt.model());
        long inputTokens = attempt.totalInputTokens();
        BigDecimal input = price.inputPerMtok();
        BigDecimal output = price.outputPerMtok();
        if (price.longContextThreshold() != null && inputTokens > price.longContextThreshold()
                && price.longInputPerMtok() != null && price.longOutputPerMtok() != null) {
            input = price.longInputPerMtok();
            output = price.longOutputPerMtok();
        }
        BigDecimal billedInput = BigDecimal.valueOf(attempt.inputTokens())
                .add(CACHE_WRITE.multiply(BigDecimal.valueOf(attempt.cacheWriteTokens())))
                .add(CACHE_READ.multiply(BigDecimal.valueOf(attempt.cacheReadTokens())));
        return input.multiply(billedInput)
                .add(output.multiply(BigDecimal.valueOf(attempt.outputTokens())))
                .divide(MILLION, 6, RoundingMode.HALF_UP);
    }
}
