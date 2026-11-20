package ua.vtc.rozklad.core.shared.security;

import jakarta.servlet.DispatcherType;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter;
import org.springframework.security.web.SecurityFilterChain;

/**
 * Stateless resource server (ARCHITECTURE.md §6). One complete matcher table, first match wins (diploma ROADMAP
 * §5.3; the rows are numbered as there):
 * <ol>
 *   <li>async and error dispatches, health, info and the API docs are open;</li>
 *   <li>{@code /api/public/**} is open;</li>
 *   <li>{@code /api/admin/import/**} → ADMIN or SERVICE_IMPORTER (import apply);</li>
 *   <li>other {@code /api/admin/**} → ADMIN;</li>
 *   <li>{@code /api/me} itself → TEACHER, ADMIN or STUDENT (the profile);</li>
 *   <li>{@code /api/me/**} → TEACHER or ADMIN (journal, curator, reports, search, home);</li>
 *   <li>{@code /api/student/**} → STUDENT (cabinet, own documents, rating claims);</li>
 *   <li>{@code /api/capabilities} → TEACHER, ADMIN or STUDENT;</li>
 *   <li>{@code /api/assist/**} → TEACHER or ADMIN;</li>
 *   <li>{@code /api/events/stream} → TEACHER, ADMIN or STUDENT;</li>
 *   <li>the bot's internal endpoints (teacher replies, absences, teachers, mail recipients) → SERVICE_NOTIFICATION;</li>
 *   <li>{@code /api/internal/notify/**} (diploma internals the bot pulls) → SERVICE_NOTIFICATION;</li>
 *   <li>the catalog snapshot → SERVICE_IMPORTER;</li>
 *   <li>any other {@code /api/internal/**} is denied;</li>
 *   <li>the rest of the actuator → ADMIN;</li>
 *   <li>everything else is denied.</li>
 * </ol>
 * The plain SERVICE role and SERVICE_CORE open nothing here, so a leaked importer token cannot answer for a
 * teacher and core's own token is useless against core. Lanes never edit this table: every endpoint has a row in
 * {@code src/test/resources/security-matrix/*.csv}, checked by {@code SecurityMatrixIT}. Ownership checks (a
 * teacher touches only own data, a student only own records) live in the services.
 */
@Configuration(proxyBeanMethods = false)
@EnableWebSecurity
@EnableMethodSecurity
public class SecurityConfig {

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
                        .requestMatchers("/api/admin/import/**").hasAnyRole(Roles.ADMIN, Roles.SERVICE_IMPORTER)
                        .requestMatchers("/api/admin/**").hasRole(Roles.ADMIN)
                        .requestMatchers("/api/me").hasAnyRole(Roles.TEACHER, Roles.ADMIN, Roles.STUDENT)
                        .requestMatchers("/api/me/**").hasAnyRole(Roles.TEACHER, Roles.ADMIN)
                        .requestMatchers("/api/student/**").hasRole(Roles.STUDENT)
                        .requestMatchers("/api/capabilities").hasAnyRole(Roles.TEACHER, Roles.ADMIN, Roles.STUDENT)
                        .requestMatchers("/api/assist/**").hasAnyRole(Roles.TEACHER, Roles.ADMIN)
                        .requestMatchers("/api/events/stream").hasAnyRole(Roles.TEACHER, Roles.ADMIN, Roles.STUDENT)
                        .requestMatchers("/api/internal/changes/**", "/api/internal/absences",
                                "/api/internal/absences/**", "/api/internal/teachers/**",
                                "/api/internal/mail-recipients")
                        .hasRole(Roles.SERVICE_NOTIFICATION)
                        .requestMatchers("/api/internal/notify/**").hasRole(Roles.SERVICE_NOTIFICATION)
                        .requestMatchers("/api/internal/catalog/**").hasRole(Roles.SERVICE_IMPORTER)
                        .requestMatchers("/api/internal/**").denyAll()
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

    /** JWKS from {@code AUTH_JWKS_URI}, issuer and audience from {@link AuthProperties} (no discovery call). */
    @Bean
    JwtDecoder jwtDecoder(AuthProperties auth) {
        NimbusJwtDecoder decoder = NimbusJwtDecoder.withJwkSetUri(auth.jwksUri().toString()).build();
        decoder.setJwtValidator(auth.tokenValidator());
        return decoder;
    }

    @Bean
    JwtAuthenticationConverter jwtAuthenticationConverter() {
        JwtAuthenticationConverter converter = new JwtAuthenticationConverter();
        converter.setJwtGrantedAuthoritiesConverter(TokenRoles::authorities);
        return converter;
    }
}
