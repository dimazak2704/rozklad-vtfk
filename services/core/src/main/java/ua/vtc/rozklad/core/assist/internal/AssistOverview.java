package ua.vtc.rozklad.core.assist.internal;

import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;
import ua.vtc.rozklad.core.assist.AssistMode;
import ua.vtc.rozklad.core.assist.AssistPurpose;
import ua.vtc.rozklad.core.assist.AssistPurposeSetting;
import ua.vtc.rozklad.core.assist.internal.AssistDtos.AiCapabilities;
import ua.vtc.rozklad.core.assist.internal.AssistDtos.CapabilitiesDto;
import ua.vtc.rozklad.core.assist.internal.AssistDtos.PurposeDto;
import ua.vtc.rozklad.core.assist.internal.AssistDtos.PurposesDto;
import ua.vtc.rozklad.core.assist.internal.AssistDtos.PurposesUpdate;

/** Read models of the capabilities endpoint and the admin purpose switches. */
@Service
public class AssistOverview {

    private final AssistService assist;
    private final PurposeSettingsService settings;

    AssistOverview(AssistService assist, PurposeSettingsService settings) {
        this.assist = assist;
        this.settings = settings;
    }

    public CapabilitiesDto capabilities() {
        PurposeSettingsService.Snapshot snapshot = settings.snapshot();
        return new CapabilitiesDto(new AiCapabilities(assist.providerMode(), assist.modes(snapshot)));
    }

    public PurposesDto purposes() {
        return view(settings.snapshot());
    }

    public PurposesDto update(PurposesUpdate update, String username) {
        List<PurposeSettingsService.Change> changes = update.purposes().stream()
                .map(change -> new PurposeSettingsService.Change(change.purpose(), change.enabled()))
                .toList();
        return view(settings.update(update.version(), changes, username));
    }

    private PurposesDto view(PurposeSettingsService.Snapshot snapshot) {
        Map<AssistPurpose, AssistMode> modes = assist.modes(snapshot);
        List<PurposeDto> rows = snapshot.purposes().stream().map(row -> dto(row, modes.get(row.getPurpose())))
                .toList();
        return new PurposesDto(snapshot.version(), assist.providerMode(), rows);
    }

    private static PurposeDto dto(AssistPurposeSetting row, AssistMode mode) {
        AssistPurpose purpose = row.getPurpose();
        return new PurposeDto(purpose, purpose.title(), row.isEnabled(), purpose.defaultEnabled(),
                purpose.studentData(), mode, row.isStored() ? row.getUpdatedAt() : null, row.getUpdatedBy());
    }
}
