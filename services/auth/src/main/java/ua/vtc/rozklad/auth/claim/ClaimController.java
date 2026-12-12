package ua.vtc.rozklad.auth.claim;

import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import java.time.Clock;
import java.time.Instant;
import java.util.Collection;
import java.util.HashSet;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.auth.config.AuthServerProperties;
import ua.vtc.rozklad.auth.login.ClientAddress;
import ua.vtc.rozklad.auth.login.LoginAttempts;

/**
 * The public side of claim codes (ROADMAP §5.8): {@code POST /auth/claim/start {code}} checks the code, keeps its
 * ticket in the browser's sign-in session and answers who it belongs to («Ви — Прізвище І. з 4КІ1?»); the next Google
 * sign-in of that session completes it ({@code GoogleAllowlist}). {@code POST /auth/claim/cancel} forgets it.
 * <p>
 * The code arrives only in the JSON body (never in a URL, so no proxy or access log sees it) and is never logged.
 * Only the SPA's own origins may call ({@code Origin} must be one of them; JSON forces a CORS preflight anyway), and
 * failed codes are rate-limited per network and overall ({@link ClaimThrottle}). Problems carry a stable {@code code}
 * and a Ukrainian {@code detail} the page shows as is.
 */
@RestController
public class ClaimController {

    static final String PROBLEM_BASE = "urn:rozklad:auth:";
    private static final Logger log = LoggerFactory.getLogger(ClaimController.class);

    private final ClaimTickets tickets;
    private final ClaimThrottle throttle;
    private final LoginAttempts attempts;
    private final Clock clock;
    private final Set<String> origins;

    public ClaimController(ClaimTickets tickets, ClaimThrottle throttle, LoginAttempts attempts, Clock clock,
            AuthServerProperties properties) {
        this.tickets = tickets;
        this.throttle = throttle;
        this.attempts = attempts;
        this.clock = clock;
        this.origins = allowedOrigins(properties);
    }

    /** The SPA's origins: the site, its configured web origins and the browser origins allowed by CORS (dev). */
    static Set<String> allowedOrigins(AuthServerProperties properties) {
        Set<URI> all = new HashSet<>(properties.webOrigins());
        all.add(properties.publicWebUrl());
        for (String origin : properties.corsOrigins()) {
            all.add(URI.create(origin.strip()));
        }
        return origins(all);
    }

    @PostMapping(path = "/claim/start", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<?> start(@RequestBody(required = false) ClaimRequest body,
            @RequestHeader(name = HttpHeaders.ORIGIN, required = false) String origin, Authentication authentication,
            HttpServletRequest request) {
        if (origin == null || !origins.contains(origin.toLowerCase(Locale.ROOT))) {
            return problem(HttpStatus.FORBIDDEN, "claim-origin", "Код можна ввести лише на сайті коледжу.");
        }
        if (authentication != null && authentication.isAuthenticated()
                && !(authentication instanceof AnonymousAuthenticationToken)) {
            return problem(HttpStatus.CONFLICT, "claim-signed-in",
                    "У цьому браузері вже виконано вхід. Вийдіть з облікового запису й відкрийте посилання знову.");
        }
        ClientAddress address = ClientAddress.of(request);
        Instant now = clock.instant();
        if (!throttle.allows(address, now)) {
            log.warn("claim code refused by the throttle from {}", address.prefix());
            return problem(HttpStatus.TOO_MANY_REQUESTS, "claim-throttled",
                    "Забагато спроб. Зачекайте кілька хвилин і спробуйте ще раз.", "Retry-After", "300");
        }
        Optional<String> code = ClaimCodes.normalise(body == null ? null : body.code());
        if (code.isEmpty()) {
            failed(address, now, null, "malformed");
            return problem(HttpStatus.BAD_REQUEST, "claim-malformed",
                    "Код має 10 символів: літери та цифри, наприклад 7KD2M-QX4PA. Перевірте його й спробуйте ще раз.");
        }
        Optional<ClaimTicket> found = tickets.findByHash(ClaimCodes.hash(code.get()));
        if (found.isEmpty()) {
            failed(address, now, null, "unknown");
            return problem(HttpStatus.NOT_FOUND, "claim-not-found",
                    "Такого коду немає. Перевірте символи або попросіть новий код у навчальній частині.");
        }
        ClaimTicket ticket = found.get();
        ClaimTicket.State state = ticket.state(now);
        if (state != ClaimTicket.State.OPEN) {
            failed(address, now, ticket, state.name().toLowerCase(Locale.ROOT));
            ResponseEntity<ProblemDetail> gone = problem(HttpStatus.GONE, "claim-gone", goneDetail(state));
            gone.getBody().setProperty("claimState", state.name());
            return gone;
        }
        ClaimSession.remember(request.getSession(), ticket.id(), now);
        attempts.record(LoginAttempts.Method.CLAIM, null, ticket.accountId(), address,
                LoginAttempts.Outcome.CLAIM_STARTED, now);
        log.info("claim ticket {} started", ticket.id());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(new ClaimStarted(ticket.studentHint(), ticket.groupCode(), ticket.expiresAt()));
    }

    /** Forgets the code of this browser («Ні, це не я»); idempotent. */
    @PostMapping("/claim/cancel")
    ResponseEntity<?> cancel(@RequestHeader(name = HttpHeaders.ORIGIN, required = false) String origin,
            HttpServletRequest request) {
        if (origin == null || !origins.contains(origin.toLowerCase(Locale.ROOT))) {
            return problem(HttpStatus.FORBIDDEN, "claim-origin", "Код можна ввести лише на сайті коледжу.");
        }
        var session = request.getSession(false);
        if (session != null) {
            ClaimSession.forget(session);
        }
        return ResponseEntity.noContent().build();
    }

    private void failed(ClientAddress address, Instant now, ClaimTicket ticket, String why) {
        attempts.record(LoginAttempts.Method.CLAIM, null, ticket == null ? null : ticket.accountId(), address,
                LoginAttempts.Outcome.CLAIM_INVALID, now);
        // сам код ніколи не потрапляє в журнал
        log.info("claim code refused: {} from {}", why, address.prefix());
    }

    static String goneDetail(ClaimTicket.State state) {
        return switch (state) {
            case USED -> "Цей код уже використано. Увійдіть через Google акаунтом коледжу.";
            case REVOKED -> "Цей код відкликано. Попросіть новий код у навчальній частині.";
            case EXPIRED -> "Термін дії коду минув. Попросіть новий код у навчальній частині.";
            case OPEN -> throw new IllegalArgumentException("an open ticket is not gone");
        };
    }

    static Set<String> origins(Collection<URI> uris) {
        Set<String> out = new HashSet<>();
        for (URI uri : uris) {
            if (uri.getScheme() == null || uri.getHost() == null) {
                continue;
            }
            String value = uri.getScheme().toLowerCase(Locale.ROOT) + "://" + uri.getHost().toLowerCase(Locale.ROOT);
            out.add(uri.getPort() > 0 ? value + ":" + uri.getPort() : value);
        }
        return Set.copyOf(out);
    }

    private static ResponseEntity<ProblemDetail> problem(HttpStatus status, String code, String detail,
            String... headers) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setType(URI.create(PROBLEM_BASE + code));
        problem.setProperty("code", code);
        ResponseEntity.BodyBuilder builder = ResponseEntity.status(status).cacheControl(CacheControl.noStore())
                .contentType(MediaType.APPLICATION_PROBLEM_JSON);
        for (int i = 0; i + 1 < headers.length; i += 2) {
            builder.header(headers[i], headers[i + 1]);
        }
        return builder.body(problem);
    }

    /** The body of {@code /claim/start}; {@link #toString} never shows the code. */
    record ClaimRequest(String code) {

        @Override
        public String toString() {
            return "ClaimRequest[code=***]";
        }
    }

    /** Who the code belongs to, for the confirmation; {@code groupCode} may be {@code null}. */
    record ClaimStarted(String studentHint, String groupCode, Instant expiresAt) {
    }
}
