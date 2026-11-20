package ua.vtc.rozklad.core.assist.internal;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import ua.vtc.rozklad.core.assist.AssistMode;
import ua.vtc.rozklad.core.assist.AssistPurpose;

/** JSON of {@code GET /api/capabilities} and {@code GET/PUT /api/admin/assist/purposes}. */
public final class AssistDtos {

    private AssistDtos() {
    }

    /** {@code GET /api/capabilities}: what the signed-in user's UI may offer. */
    public record CapabilitiesDto(AiCapabilities ai) {
    }

    /**
     * @param mode     the importer's provider: {@code LIVE}, {@code DEMO} («Демо-ШІ») or {@code OFF}
     * @param purposes every purpose with its mode ({@code OFF} when switched off)
     */
    public record AiCapabilities(AssistMode mode, Map<AssistPurpose, AssistMode> purposes) {
    }

    /** {@code GET /api/admin/assist/purposes}. */
    public record PurposesDto(long version, AssistMode providerMode, List<PurposeDto> purposes) {
    }

    /**
     * @param studentData {@code true} when the input is built from student data (off by default in production)
     * @param updatedAt   {@code null} while the purpose was never changed and has no row
     * @param updatedBy   username of the last change, {@code null} for the seeded default
     */
    public record PurposeDto(AssistPurpose purpose, String title, boolean enabled, boolean defaultEnabled,
                             boolean studentData, AssistMode mode, Instant updatedAt, String updatedBy) {
    }

    /** {@code PUT /api/admin/assist/purposes}: the version of the list read and the switches to set. */
    public record PurposesUpdate(@NotNull(message = "Вкажіть версію налаштувань.") @PositiveOrZero Long version,
                                 @NotEmpty(message = "Вкажіть хоча б одну ціль.")
                                 List<@Valid @NotNull PurposeSwitch> purposes) {
    }

    public record PurposeSwitch(@NotNull(message = "Вкажіть ціль ШІ.") AssistPurpose purpose,
                                @NotNull(message = "Вкажіть, увімкнено чи ні.") Boolean enabled) {
    }
}
