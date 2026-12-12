package ua.vtc.rozklad.notification.config;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.validation.Validation;
import jakarta.validation.Validator;
import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Configuration;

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
    void switchedOnWithoutATokenDoesNotStart() {
        // core shows the bot from TELEGRAM_ENABLED alone: a switch without a token must not reach the web
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            Validator validator = factory.getValidator();
            assertThat(validator.validate(bind(Map.of("enabled", "true", "bot-token", " "))))
                    .singleElement()
                    .satisfies(violation -> assertThat(violation.getMessage()).contains("TELEGRAM_BOT_TOKEN"));
            assertThat(validator.validate(bind(Map.of("enabled", "true")))).hasSize(1);
            assertThat(validator.validate(bind(Map.of("enabled", "true", "bot-token", "123:token")))).isEmpty();
            assertThat(validator.validate(bind(Map.of()))).as("off: no token needed").isEmpty();
        }
    }

    @Test
    void theContextRefusesTheSwitchWithoutAToken() {
        ApplicationContextRunner runner = new ApplicationContextRunner().withUserConfiguration(Bound.class)
                .withPropertyValues("app.telegram.bot-username=scheduler_vtfk_bot", "app.telegram.mode=POLLING");
        runner.withPropertyValues("app.telegram.enabled=true", "app.telegram.bot-token=")
                .run(context -> assertThat(context).hasFailed());
        runner.withPropertyValues("app.telegram.enabled=false", "app.telegram.bot-token=")
                .run(context -> assertThat(context).hasNotFailed());
    }

    @Configuration(proxyBeanMethods = false)
    @EnableConfigurationProperties(TelegramProperties.class)
    static class Bound {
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
