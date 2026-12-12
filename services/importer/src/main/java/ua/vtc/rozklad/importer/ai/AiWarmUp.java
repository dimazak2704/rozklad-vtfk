package ua.vtc.rozklad.importer.ai;

import java.util.Set;
import java.util.TreeSet;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.importer.config.AiProperties;

/**
 * After start-up, in the background, lets the provider adapter prepare its client without a paid call
 * ({@link AiExtractionPort#warmUp}): wave 1f measured over 40 s for the first assist call after a deploy. Off with
 * {@code app.ai.warm-up=false}; nothing happens when the adapter cannot call at all.
 */
@Component
class AiWarmUp {

    private final AiExtractionPort port;
    private final AiProperties properties;
    private final boolean enabled;

    AiWarmUp(AiExtractionPort port, AiProperties properties, @Value("${app.ai.warm-up:true}") boolean enabled) {
        this.port = port;
        this.properties = properties;
        this.enabled = enabled;
    }

    @EventListener(ApplicationReadyEvent.class)
    void onReady() {
        if (enabled && port.available()) {
            Thread.ofVirtual().name("ai-warm-up").start(() -> port.warmUp(models()));
        }
    }

    /** The text model and the models configured for the assist purposes. */
    Set<String> models() {
        Set<String> models = new TreeSet<>();
        models.add(properties.modelText());
        for (AiPurpose purpose : AiPurpose.values()) {
            if (purpose.assist()) {
                properties.purpose(purpose).map(AiProperties.PurposeSettings::model).ifPresent(models::add);
            }
        }
        return models;
    }
}
