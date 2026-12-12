package ua.vtc.rozklad.auth.claim;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;

/**
 * {@code /claim/**} (beside the internal and own-account chains; the paths do not overlap): anonymous, with the
 * browser's sign-in session (the pending code lives there) and its security context read, so a signed-in browser is
 * told to sign out first. No CSRF token: {@link ClaimController} accepts only JSON from the SPA's own origins, which
 * a cross-site form cannot send, and the session cookie is {@code SameSite=Lax}. Nothing here authenticates anyone,
 * so the session id does not change.
 */
@Configuration(proxyBeanMethods = false)
public class ClaimSecurityConfig {

    @SuppressWarnings("java:S4502")
    @Bean
    @Order(2)
    SecurityFilterChain claimChain(HttpSecurity http) throws Exception {
        http
                .securityMatcher("/claim/**")
                .authorizeHttpRequests(authorize -> authorize.anyRequest().permitAll())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.IF_REQUIRED))
                .csrf(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable);
        return http.build();
    }
}
