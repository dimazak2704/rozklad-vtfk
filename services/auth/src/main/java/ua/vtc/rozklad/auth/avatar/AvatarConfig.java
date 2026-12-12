package ua.vtc.rozklad.auth.avatar;

import java.time.Duration;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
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

    private static final Logger log = LoggerFactory.getLogger(AvatarConfig.class);

    @Bean
    AvatarFetcher avatarFetcher(AvatarProperties properties) {
        return new AvatarFetcher(properties);
    }

    /**
     * Without {@code AVATAR_URL_KEY} a development issuer (http) uses {@link AvatarProperties#DEV_URL_KEY}, the
     * default core has too, so the local stand shows photos with no setup; a production issuer signs nothing and
     * serves no photo until the key is set.
     */
    @Bean
    AvatarSigner avatarSigner(AvatarProperties properties, AuthServerProperties server) {
        return new AvatarSigner(effectiveKey(properties.urlKey(), server.secure()), properties.previousUrlKey());
    }

    static String effectiveKey(String configured, boolean production) {
        if (configured != null && !configured.isBlank()) {
            return configured;
        }
        if (production) {
            log.warn("AVATAR_URL_KEY is not set: avatars are off (no photo is signed or served)");
            return null;
        }
        return AvatarProperties.DEV_URL_KEY;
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
