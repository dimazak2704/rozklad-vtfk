package ua.vtc.rozklad.auth.google.classroom;

import java.util.Collection;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.authorization.AuthorizationManager;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.RequestAuthorizationContext;

/**
 * Two filter chains of the Classroom grant (the SPA part lives in the person chain under {@code /api/**}):
 * <ul>
 *   <li>{@code /internal/google/**}, ahead of the internal accounts chain ({@code /internal/**}, order 2): stateless
 *       bearer JWT of this service with {@code sub = rozklad-core} and the role {@code SERVICE_CORE} (ROADMAP §5.4).
 *       Unlike the accounts API it does not need the scope {@code accounts.manage}: core's plain service token
 *       ({@code ServiceRestClients.forService}) is enough, a notification or importer token is refused. nginx and
 *       Caddy answer 404 for {@code /auth/internal/} from outside.</li>
 *   <li>{@code /google/classroom/**}: Google's redirect back. Nothing authenticates here and no CSRF token applies (a
 *       GET that Google's redirect makes); the consent is matched by its state against the browser's own sign-in
 *       session ({@link PendingConsent}). The session is only read, never created, and its id does not change.</li>
 * </ul>
 */
@Configuration(proxyBeanMethods = false)
public class ClassroomGrantSecurityConfig {

    static final String CORE_CLIENT = "rozklad-core";
    static final String SERVICE_CORE = "SERVICE_CORE";

    @Bean
    @Order(1)
    SecurityFilterChain classroomTokenChain(HttpSecurity http) throws Exception {
        http
                .securityMatcher("/internal/google/**")
                .authorizeHttpRequests(authorize -> authorize.anyRequest().access(coreServiceOnly()))
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .csrf(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .oauth2ResourceServer(resourceServer -> resourceServer.jwt(Customizer.withDefaults()));
        return http.build();
    }

    @SuppressWarnings("java:S4502")
    @Bean
    @Order(2)
    SecurityFilterChain classroomConsentChain(HttpSecurity http) throws Exception {
        http
                .securityMatcher("/google/classroom/**")
                .authorizeHttpRequests(authorize -> authorize.anyRequest().permitAll())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.NEVER)
                        .sessionFixation(fixation -> fixation.none()))
                .csrf(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .securityContext(context -> context.requireExplicitSave(true));
        return http.build();
    }

    static AuthorizationManager<RequestAuthorizationContext> coreServiceOnly() {
        return (authentication, context) -> {
            var auth = authentication.get();
            boolean allowed = auth != null && auth.isAuthenticated() && auth.getPrincipal() instanceof Jwt jwt
                    && CORE_CLIENT.equals(jwt.getSubject())
                    && jwt.getClaim("roles") instanceof Collection<?> roles && roles.contains(SERVICE_CORE);
            return new AuthorizationDecision(allowed);
        };
    }
}
