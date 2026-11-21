package ua.vtc.rozklad.importer.ai.purpose;

import java.util.Collections;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.importer.ai.AiPurpose;

/**
 * Every {@link AssistPurposeSpec} by purpose. Start-up fails when an assist purpose has no spec, two specs claim
 * one purpose or a spec claims an import purpose: a purpose core can switch on must always be answerable.
 */
@Component
public class AssistPurposeSpecs {

    private final Map<AiPurpose, AssistPurposeSpec> byPurpose;

    public AssistPurposeSpecs(List<AssistPurposeSpec> specs) {
        Map<AiPurpose, AssistPurposeSpec> map = new EnumMap<>(AiPurpose.class);
        for (AssistPurposeSpec spec : specs) {
            if (!spec.purpose().assist()) {
                throw new IllegalStateException(spec.getClass().getSimpleName() + " describes " + spec.purpose()
                        + ", which is not an assist purpose");
            }
            AssistPurposeSpec previous = map.put(spec.purpose(), spec);
            if (previous != null) {
                throw new IllegalStateException("Two specs for " + spec.purpose() + ": "
                        + previous.getClass().getSimpleName() + " and " + spec.getClass().getSimpleName());
            }
            // промпт ресурсом: його відсутність зупиняє старт, а не перший виклик
            spec.system();
            if (spec.dailyCap() < 1) {
                throw new IllegalStateException(spec.getClass().getSimpleName() + " has no daily cap");
            }
        }
        for (AiPurpose purpose : AiPurpose.values()) {
            if (purpose.assist() && !map.containsKey(purpose)) {
                throw new IllegalStateException("No AssistPurposeSpec for " + purpose);
            }
        }
        this.byPurpose = Collections.unmodifiableMap(map);
    }

    public Optional<AssistPurposeSpec> find(AiPurpose purpose) {
        return Optional.ofNullable(byPurpose.get(purpose));
    }

    public Map<AiPurpose, AssistPurposeSpec> all() {
        return byPurpose;
    }
}
