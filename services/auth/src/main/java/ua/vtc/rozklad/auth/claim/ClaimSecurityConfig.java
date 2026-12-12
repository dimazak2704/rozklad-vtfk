package ua.vtc.rozklad.auth.claim;

import java.time.Duration;
import java.util.List;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import ua.vtc.rozklad.auth.config.AuthServerProperties;

/**
 * {@code /claim/**} (beside the internal and own-account chains; the paths do not overlap): anonymous, with the
 * browser's sign-in session (the pending code lives there) and its security context read, so a signed-in browser is
 * told to sign out first. No CSRF token: {@link ClaimController} accepts only JSON from the SPA's own origins, which
 * a cross-site form cannot send, and the session cookie is {@code SameSite=Lax}. Nothing here authenticates anyone,
 * so the session id does not change. CORS with credentials for the same origins the controller accepts (the site,
 * the web origins and, in dev, the SPA on its own port), so the CORS filter never refuses a request the controller
 * would take.
 */
@Configuration(proxyBeanMethods = false)
public class ClaimSecurityConfig {

    @SuppressWarnings("java:S4502")
    @Bean
    @Order(2)
    SecurityFilterChain claimChain(HttpSecurity http, AuthServerProperties properties) throws Exception {
        http
                .securityMatcher("/claim/**")
                .authorizeHttpRequests(authorize -> authorize.anyRequest().permitAll())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.IF_REQUIRED))
                .csrf(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .cors(cors -> cors.configurationSource(corsConfiguration(properties)));
        return http.build();
    }

    static CorsConfigurationSource corsConfiguration(AuthServerProperties properties) {
        var source = new UrlBasedCorsConfigurationSource();
        var origins = ClaimController.allowedOrigins(properties);
        if (!origins.isEmpty()) {
            var config = new CorsConfiguration();
            config.setAllowedOrigins(List.copyOf(origins));
            config.setAllowedMethods(List.of("POST"));
            config.setAllowedHeaders(List.of("Content-Type", "Accept"));
            config.setAllowCredentials(true);
            config.setMaxAge(Duration.ofHours(1));
            source.registerCorsConfiguration("/**", config);
        }
        return source;
    }
}
