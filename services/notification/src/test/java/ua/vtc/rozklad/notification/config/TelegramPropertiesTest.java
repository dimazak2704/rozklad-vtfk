package ua.vtc.rozklad.notification.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;

/** {@code app.telegram.enabled} (env {@code TELEGRAM_ENABLED}) switches the bot; a token alone does not. */
class TelegramPropertiesTest {

    @Test
    void theBotIsOffByDefaultEvenWithAToken() {
        TelegramProperties telegram = bind(Map.of("bot-token", "123:token"));
        assertThat(telegram.switchedOn()).isFalse();
        assertThat(telegram.hasToken()).isTrue();
        assertThat(telegram.enabled()).isFalse();
    }

    @Test
    void theBotNeedsTheSwitchAndAToken() {
        assertThat(bind(Map.of("enabled", "true", "bot-token", "123:token")).enabled()).isTrue();
        assertThat(bind(Map.of("enabled", "true", "bot-token", "")).enabled()).isFalse();
        assertThat(bind(Map.of("enabled", "true")).enabled()).isFalse();
    }

    @Test
    void theTokenIsNeverPrinted() {
        assertThat(bind(Map.of("enabled", "true", "bot-token", "123:AAsecret")).toString())
                .contains("enabled=true").doesNotContain("AAsecret");
    }

    private static TelegramProperties bind(Map<String, String> values) {
        Map<String, String> source = new HashMap<>();
        source.put("app.telegram.bot-username", "scheduler_vtfk_bot");
        source.put("app.telegram.mode", "POLLING");
        values.forEach((key, value) -> source.put("app.telegram." + key, value));
        return new Binder(new MapConfigurationPropertySource(source)).bind("app.telegram", TelegramProperties.class)
                .get();
    }
}
