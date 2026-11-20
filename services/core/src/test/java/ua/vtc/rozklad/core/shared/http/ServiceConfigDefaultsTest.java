package ua.vtc.rozklad.core.shared.http;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.net.URI;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Bindable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.bind.PropertySourcesPlaceholdersResolver;
import org.springframework.boot.context.properties.source.ConfigurationPropertySources;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.env.MutablePropertySources;
import org.springframework.core.env.PropertySource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.util.unit.DataSize;

/**
 * The defaults of core's {@code application.yml} that the diploma lanes rely on (ROADMAP §4.3, §5.4): upload limits,
 * the base URLs of the other services, and the scopeless registration behind {@link ServiceRestClients#forService}.
 */
class ServiceConfigDefaultsTest {

    private Binder binder;

    @BeforeEach
    void load() throws IOException {
        List<PropertySource<?>> yaml = new YamlPropertySourceLoader()
                .load("application.yml", new ClassPathResource("application.yml"));
        MutablePropertySources sources = new MutablePropertySources();
        yaml.forEach(sources::addLast);
        binder = new Binder(ConfigurationPropertySources.from(sources), new PropertySourcesPlaceholdersResolver(sources));
    }

    @Test
    void uploadsUpTo20MegabytesWithRoomForTheOtherFields() {
        assertThat(binder.bind("spring.servlet.multipart.max-file-size", DataSize.class).get())
                .isEqualTo(DataSize.ofMegabytes(20));
        assertThat(binder.bind("spring.servlet.multipart.max-request-size", DataSize.class).get())
                .isEqualTo(DataSize.ofMegabytes(21));
    }

    @Test
    void otherServicesHaveLocalDefaultsAndATenSecondTimeout() {
        ServicesProperties services = binder.bind("app.services", Bindable.of(ServicesProperties.class)).get();

        assertThat(services.notificationUrl()).isEqualTo(URI.create("http://localhost:8084"));
        assertThat(services.importerUrl()).isEqualTo(URI.create("http://localhost:8083"));
        assertThat(services.timeout()).isEqualTo(Duration.ofSeconds(10));
    }

    @Test
    void theServiceRegistrationIsTheCoreClientWithoutAScope() {
        String registration = "spring.security.oauth2.client.registration." + ServiceRestClients.SERVICE_REGISTRATION;

        assertThat(binder.bind(registration + ".client-id", String.class).get()).isEqualTo("rozklad-core");
        assertThat(binder.bind(registration + ".authorization-grant-type", String.class).get())
                .isEqualTo("client_credentials");
        assertThat(binder.bind(registration + ".provider", String.class).get()).isEqualTo("rozklad-auth");
        assertThat(binder.bind(registration + ".scope", String.class).isBound()).isFalse();
        // реєстрація для API облікових записів лишає свій scope
        assertThat(binder.bind("spring.security.oauth2.client.registration.rozklad-auth-admin.scope", String.class)
                .get()).isEqualTo("accounts.manage");
    }
}
