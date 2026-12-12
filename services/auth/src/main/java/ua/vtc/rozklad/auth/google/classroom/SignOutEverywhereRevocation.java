package ua.vtc.rozklad.auth.google.classroom;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.UUID;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * Sign-out everywhere ({@code POST /api/account/sessions/revoke-others}, P-05) also ends the Classroom grant
 * (ROADMAP 3-8c): someone who suspects a stolen session should not leave the system able to act in their Google
 * Classroom. The sessions feature stays unaware of Classroom: this interceptor watches that one endpoint and, after a
 * successful answer, deletes the caller's grant and revokes it at Google ({@link ClassroomGrants#revokeOnSignOutEverywhere}).
 * A failure here never changes the answer of the sign-out.
 */
@Configuration(proxyBeanMethods = false)
class SignOutEverywhereRevocation implements WebMvcConfigurer {

    static final String SIGN_OUT_EVERYWHERE = "/api/account/sessions/revoke-others";

    private final ClassroomGrants grants;

    SignOutEverywhereRevocation(ClassroomGrants grants) {
        this.grants = grants;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new Hook(grants)).addPathPatterns(SIGN_OUT_EVERYWHERE);
    }

    static final class Hook implements HandlerInterceptor {

        private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(Hook.class);
        private final ClassroomGrants grants;

        Hook(ClassroomGrants grants) {
            this.grants = grants;
        }

        @Override
        public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler,
                Exception failure) {
            if (failure != null || !"POST".equals(request.getMethod()) || response.getStatus() != 200) {
                return;
            }
            var auth = SecurityContextHolder.getContext().getAuthentication();
            if (!(auth != null && auth.getPrincipal() instanceof Jwt jwt)) {
                return;
            }
            UUID accountId;
            try {
                accountId = UUID.fromString(jwt.getSubject());
            } catch (IllegalArgumentException notAnAccount) {
                return;
            }
            try {
                grants.revokeOnSignOutEverywhere(accountId);
            } catch (RuntimeException unexpected) {
                log.error("Classroom grant of account {} was not revoked at sign-out everywhere", accountId,
                        unexpected);
            }
        }
    }
}
