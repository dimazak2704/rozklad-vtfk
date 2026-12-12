package ua.vtc.rozklad.core.classroom.internal;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.classroom.ClassroomProvider;
import ua.vtc.rozklad.core.classroom.ClassroomSetting;
import ua.vtc.rozklad.core.classroom.ClassroomSettingRepository;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.ExampleDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.ProviderDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.SettingsDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.SettingsUpdate;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGateways;
import ua.vtc.rozklad.core.shared.error.FieldErrorDto;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

/**
 * The classroom settings (V2_901, DEC-31): one versioned row changed by the admin. A PUT locks the row, compares
 * the version and writes; a stale one is 409 {@value ClassroomProblems#SETTINGS_CHANGED}. The provider in effect is
 * the admin's choice, otherwise {@code app.classroom.provider}; a choice the server cannot run is 422.
 */
@Service
public class ClassroomSettingsService {

    private static final Logger log = LoggerFactory.getLogger(ClassroomSettingsService.class);

    private final ClassroomSettingRepository repository;
    private final ClassroomGateways gateways;
    private final ClassroomProperties properties;

    ClassroomSettingsService(ClassroomSettingRepository repository, ClassroomGateways gateways,
                             ClassroomProperties properties) {
        this.repository = repository;
        this.gateways = gateways;
        this.properties = properties;
    }

    /** The row; one statement. */
    @Transactional(readOnly = true)
    public ClassroomSetting current() {
        return repository.findById(ClassroomSetting.ID)
                .orElseThrow(() -> new IllegalStateException("classroom_setting has no row: V2_901 not applied"));
    }

    /** The provider in effect for {@code setting}. */
    public ClassroomProvider providerOf(ClassroomSetting setting) {
        return setting.getProvider() != null ? setting.getProvider() : properties.configuredProvider();
    }

    @Transactional(readOnly = true)
    public SettingsDto read() {
        return dto(current());
    }

    /**
     * @throws FieldValidationException a template with an unknown placeholder, stray braces or a URL
     * @throws ua.vtc.rozklad.core.shared.error.BusinessRuleException a provider this server cannot run
     * @throws org.springframework.web.ErrorResponseException 409 for a stale {@code version}
     */
    @Transactional
    public SettingsDto update(SettingsUpdate update, String username) {
        List<FieldErrorDto> errors = new ArrayList<>();
        ClassroomNames.problems(update.nameTemplate(), true)
                .forEach(problem -> errors.add(new FieldErrorDto("nameTemplate", problem)));
        ClassroomNames.problems(update.sectionTemplate(), false)
                .forEach(problem -> errors.add(new FieldErrorDto("sectionTemplate", problem)));
        if (!errors.isEmpty()) {
            throw new FieldValidationException(errors);
        }
        if (update.provider() != null && !gateways.ready(update.provider())) {
            throw ClassroomProblems.providerNotReady();
        }
        ClassroomSetting row = repository.findForUpdate(ClassroomSetting.ID)
                .orElseThrow(() -> new IllegalStateException("classroom_setting has no row: V2_901 not applied"));
        if (row.getVersion() != update.version()) {
            throw ClassroomProblems.settingsChanged();
        }
        String name = update.nameTemplate().strip();
        String section = update.sectionTemplate().strip();
        if (!name.equals(row.getNameTemplate()) || !section.equals(row.getSectionTemplate())
                || update.addCurator() != row.isAddCurator() || update.provider() != row.getProvider()) {
            row.change(name, section, update.addCurator(), update.provider(), username);
            repository.flush();
            log.info("Classroom settings changed by {}: provider {}, curator as co-teacher {}", username,
                    providerOf(row), row.isAddCurator());
        }
        return dto(row);
    }

    private SettingsDto dto(ClassroomSetting row) {
        List<ProviderDto> providers = Arrays.stream(ClassroomProvider.values())
                .map(provider -> new ProviderDto(provider, gateways.ready(provider)))
                .toList();
        ExampleDto example = new ExampleDto(
                ClassroomNames.name(row.getNameTemplate(), ClassroomNames.SAMPLE, ClassroomDefaults.NAME),
                ClassroomNames.section(row.getSectionTemplate(), ClassroomNames.SAMPLE));
        return new SettingsDto(row.getVersion(), row.getNameTemplate(), row.getSectionTemplate(), row.isAddCurator(),
                providerOf(row), row.getProvider(), properties.configuredProvider(), providers,
                ClassroomNames.PLACEHOLDERS.stream().sorted().map(placeholder -> "{" + placeholder + "}").toList(),
                example, row.getUpdatedBy(), row.getUpdatedAt());
    }

    /** The defaults of V2_901, also the fallback name of a template that renders empty. */
    static final class ClassroomDefaults {

        static final String NAME = "{discipline} · {group} · {years}";

        private ClassroomDefaults() {
        }
    }
}
