package ua.vtc.rozklad.auth.avatar;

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
 * Beans of the avatar feature and the filter chain of {@code /avatars/**} (beside the own-account, claim and
 * internal chains; the paths do not overlap): anonymous, stateless, read-only. The signature in the URL is the
 * access check (ROADMAP §5.5); the response sets its own {@code Cache-Control}, so Spring Security's no-store
 * header is off here. CORS (GET only, no credentials) for the Vite origins of development, where the SPA runs on
 * another port than auth.
 */
@Configuration(proxyBeanMethods = false)
public class AvatarConfig {

    @Bean
    AvatarFetcher avatarFetcher(AvatarProperties properties) {
        return new AvatarFetcher(properties);
    }

    @Bean
    AvatarSigner avatarSigner(AvatarProperties properties) {
        return new AvatarSigner(properties.urlKey(), properties.previousUrlKey());
    }

    @Bean
    @Order(2)
    SecurityFilterChain avatarChain(HttpSecurity http, AuthServerProperties properties) throws Exception {
        http
                .securityMatcher("/avatars/**")
                .authorizeHttpRequests(authorize -> authorize.anyRequest().permitAll())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .csrf(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .headers(headers -> headers.cacheControl(cache -> cache.disable()))
                .cors(cors -> cors.configurationSource(corsConfiguration(properties)));
        return http.build();
    }

    static CorsConfigurationSource corsConfiguration(AuthServerProperties properties) {
        var source = new UrlBasedCorsConfigurationSource();
        if (!properties.corsOrigins().isEmpty()) {
            var config = new CorsConfiguration();
            config.setAllowedOrigins(List.copyOf(properties.corsOrigins()));
            config.setAllowedMethods(List.of("GET"));
            config.setAllowCredentials(false);
            config.setMaxAge(Duration.ofHours(1));
            source.registerCorsConfiguration("/**", config);
        }
        return source;
    }
}
