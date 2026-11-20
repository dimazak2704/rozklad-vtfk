package ua.vtc.rozklad.importer.assist;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.util.List;
import tools.jackson.databind.JsonNode;

/** JSON of the assist API (wire contract with core's {@code ImporterAssistClient}, ROADMAP §5.7). */
public final class AssistDtos {

    /** Upper bounds of one request: core masks at most 100 000 input characters, the rest is headroom. */
    static final int MAX_HASHES = 100_000;
    static final int MAX_ALLOWLIST = 10_000;

    private AssistDtos() {
    }

    /**
     * {@code POST /api/import/ai/assist/{purpose}}.
     *
     * @param input masked JSON built by core (any shape the purpose's prompt expects)
     * @param guard the salted deny-list and the placeholders of this request
     */
    public record AssistRequest(@NotNull(message = "Вкажіть вхідні дані.") JsonNode input,
                                @NotNull(message = "Вкажіть параметри перевірки.") @Valid Guard guard) {
    }

    /**
     * @param salt      per-request salt of the hashes
     * @param hashes    32 lower-case hex digits each: the first 16 bytes of SHA-256(salt + ":" + word form)
     * @param allowlist placeholders core put into the input ({@code [S1]}, {@code [PERSON]}, …)
     */
    public record Guard(@NotBlank(message = "Вкажіть сіль.") @Size(max = 200) String salt,
                        @NotNull(message = "Вкажіть список хешів.") @Size(max = MAX_HASHES)
                        List<@NotNull @Pattern(regexp = "[0-9a-f]{32}", message = "Очікується 32 шістнадцяткові цифри.")
                                String> hashes,
                        @Size(max = MAX_ALLOWLIST) List<@NotNull @Size(max = 64) String> allowlist) {

        public Guard {
            allowlist = allowlist == null ? List.of() : allowlist;
        }
    }

    /**
     * The answer: {@code output} fits the purpose's schema; {@code mode} is {@code LIVE} or {@code DEMO}
     * («Демо-ШІ»); usage of the call for the admin's overview.
     */
    public record AssistResponse(String purpose, JsonNode output, String mode, String provider, String model,
                                 long inputTokens, long outputTokens, BigDecimal costUsd) {
    }

    /** {@code GET /api/import/ai/assist/status}: {@code mode} = {@code LIVE|DEMO|OFF}, {@code provider} its source. */
    public record AssistStatus(String mode, String provider) {
    }
}
