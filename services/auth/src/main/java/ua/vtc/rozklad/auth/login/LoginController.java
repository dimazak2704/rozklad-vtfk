package ua.vtc.rozklad.auth.login;

import jakarta.servlet.http.HttpServletRequest;
import java.time.Clock;
import java.util.Map;
import java.util.Set;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import ua.vtc.rozklad.auth.claim.ClaimProperties;
import ua.vtc.rozklad.auth.claim.ClaimSession;
import ua.vtc.rozklad.auth.config.AuthServerProperties;
import ua.vtc.rozklad.auth.google.GoogleSignIn;

/**
 * The Ukrainian sign-in page ({@code GET /auth/login}). The form posts to {@code /auth/login}; Spring
 * Security handles the post. Error codes in the query string map to one fixed message each, so nothing a
 * visitor types is ever echoed back. A browser with a pending claim code ({@code /claim}, ROADMAP §5.8) goes
 * straight on to Google: a student signs in only there, and the code completes on that sign-in.
 */
@Controller
public class LoginController {

    static final Map<String, String> MESSAGES = Map.ofEntries(Map.entry(
            "claim_invalid", "Код активації вже недійсний: його використано, відкликано або термін минув. "
                    + "Попросіть новий код у навчальній частині."), Map.entry(
            "claim_conflict", "Цей Google-акаунт або його адреса вже належить іншому обліковому запису. "
                    + "Зверніться до навчальної частини."), Map.entry(
            "claim_domain", "Для активації увійдіть корпоративним Google-акаунтом коледжу, а не особистим."),
            Map.entry(
            "credentials", "Неправильний логін або пароль."), Map.entry(
            "throttled", "Забагато спроб. Спробуйте пізніше або, якщо ваш вхід прив'язано до Google, увійдіть через Google."),
            Map.entry("throttled_password_only", "Забагато спроб. Спробуйте пізніше."), Map.entry(
            "not_allowed", "Цієї адреси немає у списку доступу. Зверніться до навчальної частини."), Map.entry(
            "google", "Не вдалося увійти через Google. Спробуйте ще раз."));
    /** Messages about Google, not about the password form. */
    private static final Set<String> NOT_PASSWORD = Set.of("google", "not_allowed", "claim_invalid", "claim_conflict",
            "claim_domain");

    private final AuthServerProperties properties;
    /** Google is shown only when it is configured; otherwise the page has the password form alone. */
    private final boolean googleEnabled;
    private final ClaimProperties claims;
    private final Clock clock;

    public LoginController(AuthServerProperties properties, GoogleSignIn google, ClaimProperties claims, Clock clock) {
        this.properties = properties;
        this.googleEnabled = google.enabled();
        this.claims = claims;
        this.clock = clock;
    }

    /** {@code /auth/} has nothing of its own: show the sign-in page. */
    @GetMapping("/")
    String root() {
        return "redirect:/login";
    }

    @GetMapping("/login")
    String login(@RequestParam(name = "error", required = false) String error, Authentication authentication,
            Model model, HttpServletRequest request) {
        if (error == null && authentication != null && authentication.isAuthenticated()
                && !(authentication instanceof AnonymousAuthenticationToken)) {
            // уже увійшли: сайт сам завершить вхід через SSO
            return "redirect:" + publicWebUrl() + "/login";
        }
        if (error == null && googleEnabled
                && ClaimSession.pending(request, claims.pendingLifetime(), clock.instant()).isPresent()) {
            // код активації чекає на вхід через Google: форма пароля студентові ні до чого
            return "redirect:/oauth2/authorization/google";
        }
        model.addAttribute("message", message(error, googleEnabled));
        model.addAttribute("passwordError", error != null && !NOT_PASSWORD.contains(error));
        model.addAttribute("googleEnabled", googleEnabled);
        model.addAttribute("publicWebUrl", publicWebUrl());
        return "login";
    }

    /**
     * {@code ?error} without a value is a wrong password; unknown codes show the generic text too. The
     * throttled text points to Google only when Google sign-in exists.
     */
    static String message(String error, boolean googleEnabled) {
        if (error == null) {
            return null;
        }
        String code = error.isEmpty() || "throttled_password_only".equals(error) ? "credentials" : error;
        if ("throttled".equals(code) && !googleEnabled) {
            code = "throttled_password_only";
        }
        return MESSAGES.getOrDefault(code, MESSAGES.get("credentials"));
    }

    private String publicWebUrl() {
        String url = properties.publicWebUrl().toString();
        return url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
    }
}
