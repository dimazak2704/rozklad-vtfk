package ua.vtc.rozklad.core.shared.security;

import jakarta.servlet.DispatcherType;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter;
import org.springframework.security.web.SecurityFilterChain;

/**
 * Stateless resource server (ARCHITECTURE.md §6). Path rules: public API and health are open. The office
 * ({@code /api/admin/**}) → ADMIN or DISPATCHER (import apply also SERVICE_IMPORTER), except the system area
 * ({@link #SYSTEM_PATHS}: settings, access, invites, linking an account to a teacher), where ADMIN and DISPATCHER
 * read ({@code GET}) and only ADMIN changes, so a dispatcher can never grant access or change roles.
 * {@code /api/me/**} → TEACHER, ADMIN or DISPATCHER, SSE → ADMIN, DISPATCHER or TEACHER. The internal API is split
 * per service account: the bot's endpoints (teacher replies, absences, teachers, mail recipients) →
 * SERVICE_NOTIFICATION, the catalog snapshot → SERVICE_IMPORTER, any other {@code /api/internal/**} is denied, as
 * is everything else. The plain SERVICE role opens nothing here, so a leaked importer token cannot answer for a
 * teacher. The actuator stays ADMIN's. Ownership checks (a teacher touches only own data) live in the services.
 */
@Configuration(proxyBeanMethods = false)
@EnableWebSecurity
@EnableMethodSecurity
public class SecurityConfig {

    /**
     * System area: ADMIN and DISPATCHER may read (GET), only ADMIN may change. Every other {@code /api/admin/**}
     * path is the office's (ADMIN, DISPATCHER). Add new settings, Telegram, notification or access endpoints here.
     */
    static final String[] SYSTEM_PATHS = {"/api/admin/settings", "/api/admin/settings/**", "/api/admin/access",
            "/api/admin/access/**", "/api/admin/invites", "/api/admin/invites/**", "/api/admin/teachers/*/account",
            "/api/admin/teachers/*/account/**"};

    @Bean
    SecurityFilterChain apiSecurityFilterChain(HttpSecurity http, ProblemDetailSecurityHandlers problemHandlers,
                                               JwtAuthenticationConverter jwtAuthenticationConverter)
            throws Exception {
        http
                .csrf(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .formLogin(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(auth -> auth
                        .dispatcherTypeMatchers(DispatcherType.ASYNC, DispatcherType.ERROR).permitAll()
                        .requestMatchers("/actuator/health", "/actuator/health/**", "/actuator/info").permitAll()
                        .requestMatchers("/v3/api-docs", "/v3/api-docs/**", "/swagger-ui.html", "/swagger-ui/**")
                        .permitAll()
                        .requestMatchers("/api/public/**").permitAll()
                        .requestMatchers("/api/admin/import/**")
                        .hasAnyRole(Roles.ADMIN, Roles.DISPATCHER, Roles.SERVICE_IMPORTER)
                        .requestMatchers(HttpMethod.GET, SYSTEM_PATHS).hasAnyRole(Roles.ADMIN, Roles.DISPATCHER)
                        .requestMatchers(SYSTEM_PATHS).hasRole(Roles.ADMIN)
                        .requestMatchers("/api/admin/**").hasAnyRole(Roles.ADMIN, Roles.DISPATCHER)
                        .requestMatchers("/api/me", "/api/me/**").hasAnyRole(Roles.TEACHER, Roles.ADMIN, Roles.DISPATCHER)
                        .requestMatchers("/api/internal/changes/**", "/api/internal/absences",
                                "/api/internal/absences/**", "/api/internal/teachers/**",
                                "/api/internal/mail-recipients")
                        .hasRole(Roles.SERVICE_NOTIFICATION)
                        .requestMatchers("/api/internal/catalog/**").hasRole(Roles.SERVICE_IMPORTER)
                        .requestMatchers("/api/internal/**").denyAll()
                        .requestMatchers("/api/events/stream").hasAnyRole(Roles.ADMIN, Roles.DISPATCHER, Roles.TEACHER)
                        .requestMatchers("/actuator/**").hasRole(Roles.ADMIN)
                        .anyRequest().denyAll())
                .oauth2ResourceServer(resourceServer -> resourceServer
                        .jwt(jwt -> jwt.jwtAuthenticationConverter(jwtAuthenticationConverter))
                        .authenticationEntryPoint(problemHandlers)
                        .accessDeniedHandler(problemHandlers))
                .exceptionHandling(exceptions -> exceptions
                        .authenticationEntryPoint(problemHandlers)
                        .accessDeniedHandler(problemHandlers));
        return http.build();
    }

    /**
     * JWKS from {@code AUTH_JWKS_URI} (cached; unknown key ids refetch it at most twice per 30 s), issuer and
     * audience from {@link AuthProperties} (no discovery call).
     */
    @Bean
    JwtDecoder jwtDecoder(AuthProperties auth) {
        return JwksDecoder.create(auth.jwksUri(), auth.tokenValidator());
    }

    @Bean
    JwtAuthenticationConverter jwtAuthenticationConverter() {
        JwtAuthenticationConverter converter = new JwtAuthenticationConverter();
        converter.setJwtGrantedAuthoritiesConverter(TokenRoles::authorities);
        return converter;
    }
}
