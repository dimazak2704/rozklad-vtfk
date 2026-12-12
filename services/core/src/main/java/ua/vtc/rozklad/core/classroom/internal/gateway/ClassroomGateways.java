package ua.vtc.rozklad.core.classroom.internal.gateway;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.util.Objects;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.classroom.ClassroomProvider;
import ua.vtc.rozklad.core.classroom.internal.ClassroomProperties;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGatewayException.Reason;
import ua.vtc.rozklad.core.shared.http.ExternalRestClients;
import ua.vtc.rozklad.core.shared.http.ServiceRestClients;

/**
 * The three {@link ClassroomGateway} providers. The fake one always exists; the domain and teacher ones build their
 * HTTP clients on first use (core starts without Google and without auth's Classroom endpoint). A provider is
 * <em>ready</em> when it may serve requests: the fake one only where it is the configured provider (never a demo
 * class in production), the domain one with a domain and a key file, the teacher one always (a teacher without a
 * grant gets 409 at call time).
 */
@Component
public class ClassroomGateways {

    private static final Logger log = LoggerFactory.getLogger(ClassroomGateways.class);

    private final ExternalRestClients external;
    private final ServiceRestClients services;
    private final ClassroomProperties properties;
    private final Clock clock;
    private final JsonMapper json = JsonMapper.builder().build();
    private final FakeClassroomGateway fake = new FakeClassroomGateway();
    private volatile ClassroomGateway domain;
    private volatile ClassroomGateway teacher;

    ClassroomGateways(ExternalRestClients external, ServiceRestClients services, ClassroomProperties properties,
                      Clock clock) {
        this.external = external;
        this.services = services;
        this.properties = properties;
        this.clock = clock;
        log.info("Google Classroom provider: {}{}", properties.configuredProvider(),
                properties.configuredProvider() == ClassroomProvider.FAKE ? " (демо-Classroom)" : "");
        if (properties.configuredProvider() == ClassroomProvider.DOMAIN && !properties.domainConfigured()) {
            log.warn("Classroom provider DOMAIN needs app.classroom.domain and app.classroom.sa-key-file: "
                    + "creating classes answers CLASSROOM_NOT_CONFIGURED until both are set");
        }
    }

    public boolean ready(ClassroomProvider provider) {
        return switch (Objects.requireNonNull(provider, "provider")) {
            case FAKE -> properties.configuredProvider() == ClassroomProvider.FAKE;
            case DOMAIN -> properties.domainConfigured();
            case TEACHER -> true;
        };
    }

    /**
     * @throws ClassroomGatewayException {@code NOT_CONFIGURED} for a provider that is not {@link #ready}
     */
    public ClassroomGateway gateway(ClassroomProvider provider) {
        if (!ready(provider)) {
            throw new ClassroomGatewayException(Reason.NOT_CONFIGURED, 0, "the provider " + provider
                    + " is not configured");
        }
        return switch (provider) {
            case FAKE -> fake;
            case DOMAIN -> domain();
            case TEACHER -> teacher();
        };
    }

    /** The fake provider itself (integration tests plan failures with it). */
    public FakeClassroomGateway fake() {
        return fake;
    }

    private ClassroomGateway domain() {
        ClassroomGateway built = domain;
        if (built == null) {
            synchronized (this) {
                built = domain;
                if (built == null) {
                    var tokens = new ServiceAccountTokens(external.forExternal(properties.tokenUrl(),
                            properties.timeout()), properties.tokenUrl().toString(), new KeyFile(), json, clock);
                    built = new DomainClassroomGateway(rest(), tokens, properties::inDomain, properties.adminEmail());
                    domain = built;
                }
            }
        }
        return built;
    }

    private ClassroomGateway teacher() {
        ClassroomGateway built = teacher;
        if (built == null) {
            synchronized (this) {
                built = teacher;
                if (built == null) {
                    var tokens = new AuthClassroomTokens(services.forService(properties.authUrl(),
                            properties.timeout()), json, clock);
                    built = new TeacherClassroomGateway(rest(), tokens);
                    teacher = built;
                }
            }
        }
        return built;
    }

    private GoogleClassroomRest rest() {
        return new GoogleClassroomRest(external.forExternal(properties.apiUrl(), properties.timeout()), json);
    }

    /** The service account key, read from the file on first use and kept; a bad file is retried next time. */
    private final class KeyFile implements Supplier<ServiceAccountKey> {

        private volatile ServiceAccountKey key;

        @Override
        public ServiceAccountKey get() {
            ServiceAccountKey loaded = key;
            if (loaded == null) {
                try {
                    loaded = ServiceAccountKey.parse(Files.readAllBytes(Path.of(properties.saKeyFile())), json);
                } catch (IOException e) {
                    log.warn("The Classroom service account key file cannot be read: {}",
                            e.getClass().getSimpleName());
                    throw new ClassroomGatewayException(Reason.NOT_CONFIGURED, 0, "the key file cannot be read", e);
                }
                key = loaded;
            }
            return loaded;
        }
    }
}
