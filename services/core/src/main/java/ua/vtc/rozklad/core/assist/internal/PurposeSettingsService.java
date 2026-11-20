package ua.vtc.rozklad.core.assist.internal;

import java.net.URI;
import java.time.Clock;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.assist.AssistPurpose;
import ua.vtc.rozklad.core.assist.AssistPurposeSetting;
import ua.vtc.rozklad.core.assist.AssistPurposeSettingRepository;
import ua.vtc.rozklad.core.shared.error.FieldErrorDto;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

/**
 * The per-purpose AI switches (DEC-10, DEC-31). The list has one version for optimistic locking (ROADMAP §4.3 rule
 * 2): the sum of (row version + 1) over the stored rows, so it grows with every changed row and every inserted one.
 * A PUT locks all rows, compares the version and writes; a stale one is 409 {@code ASSIST_PURPOSES_CHANGED}.
 */
@Service
public class PurposeSettingsService {

    public static final String PURPOSES_CHANGED = "ASSIST_PURPOSES_CHANGED";
    private static final Logger log = LoggerFactory.getLogger(PurposeSettingsService.class);

    private final AssistPurposeSettingRepository settings;
    private final Clock clock;

    PurposeSettingsService(AssistPurposeSettingRepository settings, Clock clock) {
        this.settings = settings;
        this.clock = clock;
    }

    /** Every purpose in enum order with its switch; a purpose without a row has its default. One query. */
    @Transactional(readOnly = true)
    public Snapshot snapshot() {
        return snapshotOf(settings.findAll());
    }

    @Transactional(readOnly = true)
    public boolean enabled(AssistPurpose purpose) {
        return settings.findById(purpose).map(AssistPurposeSetting::isEnabled).orElse(purpose.defaultEnabled());
    }

    /**
     * Applies the listed switches (purposes not listed keep theirs).
     *
     * @throws FieldValidationException a purpose listed twice
     * @throws ErrorResponseException   409 {@value #PURPOSES_CHANGED} for a stale version
     */
    @Transactional
    public Snapshot update(long version, List<Change> changes, String username) {
        Set<AssistPurpose> seen = new HashSet<>();
        List<FieldErrorDto> errors = new ArrayList<>();
        for (int i = 0; i < changes.size(); i++) {
            if (!seen.add(changes.get(i).purpose())) {
                errors.add(new FieldErrorDto("purposes[" + i + "].purpose", "Ціль ШІ вказано двічі."));
            }
        }
        if (!errors.isEmpty()) {
            throw new FieldValidationException(errors);
        }
        List<AssistPurposeSetting> rows = settings.findAllForUpdate();
        if (version(rows) != version) {
            throw stale();
        }
        Map<AssistPurpose, AssistPurposeSetting> byPurpose = new EnumMap<>(AssistPurpose.class);
        rows.forEach(row -> byPurpose.put(row.getPurpose(), row));
        for (Change change : changes) {
            AssistPurposeSetting row = byPurpose.get(change.purpose());
            if (row == null) {
                row = new AssistPurposeSetting(change.purpose(), clock.instant());
                row.change(change.enabled(), username, clock.instant());
                settings.save(row);
                byPurpose.put(change.purpose(), row);
            } else if (row.isEnabled() != change.enabled()) {
                row.change(change.enabled(), username, clock.instant());
            }
        }
        settings.flush();
        log.info("AI purpose switches changed by {}: {}", username, changes);
        return snapshotOf(new ArrayList<>(byPurpose.values()));
    }

    private static Snapshot snapshotOf(List<AssistPurposeSetting> rows) {
        Map<AssistPurpose, AssistPurposeSetting> byPurpose = new EnumMap<>(AssistPurpose.class);
        rows.forEach(row -> byPurpose.put(row.getPurpose(), row));
        List<AssistPurposeSetting> all = new ArrayList<>();
        for (AssistPurpose purpose : AssistPurpose.values()) {
            AssistPurposeSetting row = byPurpose.get(purpose);
            all.add(row != null ? row : new AssistPurposeSetting(purpose, java.time.Instant.EPOCH));
        }
        return new Snapshot(version(rows), all);
    }

    private static long version(List<AssistPurposeSetting> rows) {
        long sum = 0;
        for (AssistPurposeSetting row : rows) {
            sum += row.getVersion() + 1;
        }
        return sum;
    }

    private static ErrorResponseException stale() {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT,
                "Налаштування ШІ щойно змінив інший адміністратор. Оновіть сторінку та повторіть дію.");
        body.setType(URI.create("urn:rozklad:problem:stale-data"));
        body.setTitle("Дані змінилися");
        body.setProperty("code", PURPOSES_CHANGED);
        return new ErrorResponseException(HttpStatus.CONFLICT, body, null);
    }

    /** One switch of a PUT. */
    public record Change(AssistPurpose purpose, boolean enabled) {
    }

    /**
     * The list with its version; every purpose of the enum in order (a purpose without a row: its default, never
     * changed — {@code updatedAt} is the epoch).
     */
    public record Snapshot(long version, List<AssistPurposeSetting> purposes) {

        public Snapshot {
            purposes = List.copyOf(purposes);
        }

        public boolean enabled(AssistPurpose purpose) {
            return purposes.stream().filter(row -> row.getPurpose() == purpose)
                    .findFirst().map(AssistPurposeSetting::isEnabled).orElse(purpose.defaultEnabled());
        }
    }
}
