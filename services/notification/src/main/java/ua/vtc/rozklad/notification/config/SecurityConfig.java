package ua.vtc.rozklad.notification.config;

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
 * Stateless resource server (CONTRACTS §6):
 * <ul>
 *   <li>{@code GET /api/documents/orders/{id}.{docx|pdf|png}} — public; the service must serve
 *       only PUBLISHED orders;</li>
 *   <li>{@code POST /api/documents/orders/render} — ADMIN or DISPATCHER (the order draft preview);</li>
 *   <li>{@code POST /api/notify/bindings/codes}, {@code GET|DELETE /api/notify/bindings/me} — ADMIN, DISPATCHER or
 *       TEACHER (the service lets only ADMIN create codes other than one's own teacher code);</li>
 *   <li>{@code /api/notify/email/me}, {@code …/me/test} — ADMIN, DISPATCHER or TEACHER (own settings only);</li>
 *   <li>{@code POST /api/notify/telegram/webhook} — open, the Telegram secret header is checked in
 *       the controller;</li>
 *   <li>other {@code /api/notify/**} ({@link #SYSTEM_PATHS}: Telegram and e-mail admin) — ADMIN and DISPATCHER
 *       read ({@code GET}), only ADMIN changes;</li>
 *   <li>{@code /actuator/**} — ADMIN; everything else is denied.</li>
 * </ul>
 */
@Configuration(proxyBeanMethods = false)
@EnableWebSecurity
@EnableMethodSecurity
public class SecurityConfig {

    public static final String ADMIN = "ADMIN";
    public static final String DISPATCHER = "DISPATCHER";
    public static final String TEACHER = "TEACHER";

    /**
     * System area (Telegram admin, e-mail admin): ADMIN and DISPATCHER may read ({@code GET}), only ADMIN may
     * change. The caller's own endpoints ({@code bindings/codes}, {@code bindings/me}, {@code email/me}) are matched
     * before these. Add new Telegram or notification admin endpoints under this prefix.
     */
    static final String[] SYSTEM_PATHS = {"/api/notify/**"};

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
                        .requestMatchers(HttpMethod.POST, "/api/documents/orders/render").hasAnyRole(ADMIN, DISPATCHER)
                        .requestMatchers(HttpMethod.GET, "/api/documents/orders/*").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/notify/telegram/webhook").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/notify/bindings/codes")
                        .hasAnyRole(ADMIN, DISPATCHER, TEACHER)
                        .requestMatchers(HttpMethod.GET, "/api/notify/bindings/me").hasAnyRole(ADMIN, DISPATCHER, TEACHER)
                        .requestMatchers(HttpMethod.DELETE, "/api/notify/bindings/me")
                        .hasAnyRole(ADMIN, DISPATCHER, TEACHER)
                        .requestMatchers("/api/notify/email/me", "/api/notify/email/me/test")
                        .hasAnyRole(ADMIN, DISPATCHER, TEACHER)
                        .requestMatchers(HttpMethod.GET, SYSTEM_PATHS).hasAnyRole(ADMIN, DISPATCHER)
                        .requestMatchers(SYSTEM_PATHS).hasRole(ADMIN)
                        .requestMatchers("/actuator/**").hasRole(ADMIN)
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

    /** JWKS from {@code AUTH_JWKS_URI} (cached; unknown key ids refetch it at most twice per 30 s). */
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
