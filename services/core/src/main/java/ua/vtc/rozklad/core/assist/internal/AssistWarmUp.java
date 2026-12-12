package ua.vtc.rozklad.core.assist.internal;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * Warms the AI path once after start-up (wave 1f: the first AI call after a deploy took over 40 s): in the
 * background it asks the importer for its provider mode, which fetches core's service token from auth, opens the
 * connection and caches the mode, so the first real call pays none of that. The importer warms its provider client
 * on its own start-up. No AI call is made and nothing is paid. Off with {@code app.assist.warm-up=false}.
 */
@Component
class AssistWarmUp {

    private static final Logger log = LoggerFactory.getLogger(AssistWarmUp.class);

    private final ProviderStatus provider;
    private final AssistProperties properties;

    AssistWarmUp(ProviderStatus provider, AssistProperties properties) {
        this.provider = provider;
        this.properties = properties;
    }

    @EventListener(ApplicationReadyEvent.class)
    void onReady() {
        if (properties.warmUp()) {
            Thread.ofVirtual().name("assist-warm-up").start(this::warmUp);
        }
    }

    /** Never throws: a failed warm-up only means the first call is slower. */
    void warmUp() {
        long started = System.nanoTime();
        try {
            log.info("AI provider mode after start-up: {} ({} ms)", provider.current(),
                    (System.nanoTime() - started) / 1_000_000);
        } catch (RuntimeException e) {
            log.info("AI warm-up skipped: {}", e.getClass().getSimpleName());
        }
    }
}
