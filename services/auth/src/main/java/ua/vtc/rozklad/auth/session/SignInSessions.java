package ua.vtc.rozklad.auth.session;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.session.FindByIndexNameSessionRepository;
import org.springframework.session.Session;
import org.springframework.stereotype.Service;
import ua.vtc.rozklad.auth.config.AuthServerProperties;
import ua.vtc.rozklad.auth.login.ClientAddress;

/**
 * «Активні сеанси» (P-05): the browser sign-in sessions of an account (Spring Session rows indexed by the principal
 * name, the account id) with a description written at sign-in ({@code authorization_meta}: method, browser, system,
 * network). Each session is addressed by a random public id stored in its attribute
 * {@link SessionAttributes#SESSION_HANDLE}, never by the session id. Ending a session deletes it: that browser's next
 * silent renew gets {@code login_required}. Access tokens it already holds stay valid until they expire
 * ({@code app.auth.tokens.web-access}, reported as {@link Overview#accessTokenTtlSeconds()}), because they are
 * self-contained JWTs that no service looks up.
 */
@Service
public class SignInSessions {

    private static final Logger log = LoggerFactory.getLogger(SignInSessions.class);

    /** How the session was signed in. */
    public enum Method { PASSWORD, GOOGLE }

    private final Repository<?> sessions;
    private final JdbcClient jdbc;
    private final Clock clock;
    private final AuthServerProperties properties;
    private final ApplicationEventPublisher events;

    public SignInSessions(FindByIndexNameSessionRepository<? extends Session> sessions, JdbcClient jdbc, Clock clock,
            AuthServerProperties properties, ApplicationEventPublisher events) {
        this.sessions = Repository.of(sessions);
        this.jdbc = jdbc;
        this.clock = clock;
        this.properties = properties;
        this.events = events;
    }

    /**
     * Describes the session of a sign-in that just succeeded (after the session id changed). A second sign-in in
     * the same browser session (a Google re-authentication) replaces the description.
     */
    public void started(HttpServletRequest request, UUID accountId, Method method) {
        HttpSession session = request.getSession();
        if (session.getAttribute(SessionAttributes.SESSION_HANDLE) instanceof String previous) {
            deleteMeta(previous);
        }
        UUID handle = UUID.randomUUID();
        UserAgents.Device device = UserAgents.parse(request.getHeader("User-Agent"));
        insertMeta(handle, accountId, method, device, ClientAddress.of(request).prefix(), clock.instant());
        session.setAttribute(SessionAttributes.SESSION_HANDLE, handle.toString());
    }

    /**
     * The live sessions of the account, the one of this request first, then the most recently active.
     *
     * @param currentSessionId the session whose cookie came with the request, or {@code null}
     */
    public Overview list(UUID accountId, String currentSessionId) {
        Map<String, ? extends Session> live = sessions.byPrincipal(accountId);
        Map<String, UUID> handles = new HashMap<>();
        for (Map.Entry<String, ? extends Session> entry : live.entrySet()) {
            handles.put(entry.getKey(), handleOf(entry.getKey(), entry.getValue(), accountId));
        }
        Map<UUID, Meta> metas = metas(handles.values());
        Duration maxLifetime = properties.session().maxLifetime();
        List<SessionView> views = new ArrayList<>();
        for (Map.Entry<String, ? extends Session> entry : live.entrySet()) {
            Session session = entry.getValue();
            UUID handle = handles.get(entry.getKey());
            Meta meta = metas.get(handle);
            Instant signedInAt = session.getAttribute(SessionAttributes.AUTHENTICATED_AT) instanceof Long millis
                    ? Instant.ofEpochMilli(millis) : session.getCreationTime();
            Instant idleEnd = session.getLastAccessedTime().plus(session.getMaxInactiveInterval());
            Instant absoluteEnd = signedInAt.plus(maxLifetime);
            views.add(new SessionView(handle, Objects.equals(entry.getKey(), currentSessionId),
                    meta == null ? null : meta.method(), meta == null ? null : meta.browser(),
                    meta == null ? null : meta.os(), meta == null ? null : meta.network(), signedInAt,
                    session.getLastAccessedTime(), idleEnd.isBefore(absoluteEnd) ? idleEnd : absoluteEnd));
        }
        views.sort(Comparator.comparing(SessionView::current).reversed()
                .thenComparing(SessionView::lastActiveAt, Comparator.reverseOrder()));
        return new Overview(views, accessTokenTtlSeconds());
    }

    /**
     * Ends one other session of the account.
     *
     * @throws SessionRefusal 404 when the account has no live session with this id, 409 for the current session
     */
    public void revoke(UUID accountId, UUID handle, String currentSessionId) {
        for (Map.Entry<String, ? extends Session> entry : sessions.byPrincipal(accountId).entrySet()) {
            if (handle.toString().equals(entry.getValue().getAttribute(SessionAttributes.SESSION_HANDLE))) {
                if (entry.getKey().equals(currentSessionId)) {
                    throw new SessionRefusal(SessionRefusal.Problem.CURRENT);
                }
                sessions.delete(entry.getKey());
                deleteMeta(handle.toString());
                log.info("sign-in session {} of account {} ended by its owner", handle, accountId);
                return;
            }
        }
        throw new SessionRefusal(SessionRefusal.Problem.NOT_FOUND);
    }

    /**
     * Ends every session of the account except the current one ({@code null}: none came with the request, so all
     * end). Then publishes {@link OtherSessionsRevoked}, so other features (the Classroom grant) can end what they hold
     * for the account.
     *
     * @return how many ended
     */
    public int revokeOthers(UUID accountId, String currentSessionId) {
        int ended = 0;
        for (Map.Entry<String, ? extends Session> entry : sessions.byPrincipal(accountId).entrySet()) {
            if (entry.getKey().equals(currentSessionId)) {
                continue;
            }
            sessions.delete(entry.getKey());
            if (entry.getValue().getAttribute(SessionAttributes.SESSION_HANDLE) instanceof String handle) {
                deleteMeta(handle);
            }
            ended++;
        }
        log.info("account {} ended {} other sign-in sessions", accountId, ended);
        events.publishEvent(new OtherSessionsRevoked(accountId, ended));
        return ended;
    }

    /** {@code app.auth.tokens.web-access} in seconds: how long a revoked browser may still call the API. */
    public long accessTokenTtlSeconds() {
        return properties.tokens().webAccess().toSeconds();
    }

    /** The public id of a session; a session from before this feature gets one now (without a description). */
    private UUID handleOf(String sessionId, Session session, UUID accountId) {
        if (session.getAttribute(SessionAttributes.SESSION_HANDLE) instanceof String value) {
            try {
                return UUID.fromString(value);
            } catch (IllegalArgumentException damaged) {
                // зіпсоване значення: видаємо новий id
            }
        }
        UUID handle = UUID.randomUUID();
        sessions.setAttribute(sessionId, SessionAttributes.SESSION_HANDLE, handle.toString());
        log.debug("sign-in session of account {} got a public id", accountId);
        return handle;
    }

    private void insertMeta(UUID handle, UUID accountId, Method method, UserAgents.Device device, String prefix,
            Instant now) {
        jdbc.sql("""
                INSERT INTO authorization_meta (id, account_id, method, browser, os, ip_prefix, created_at)
                VALUES (?, ?, ?, ?, ?, CAST(? AS cidr), ?)
                """)
                .param(handle)
                .param(accountId)
                .param(method.name())
                .param(device.browser())
                .param(device.os())
                .param(prefix)
                .param(Timestamp.from(now))
                .update();
    }

    private void deleteMeta(String handle) {
        try {
            jdbc.sql("DELETE FROM authorization_meta WHERE id = ?").param(UUID.fromString(handle)).update();
        } catch (IllegalArgumentException damaged) {
            // не UUID: рядка з таким id немає
        }
    }

    private Map<UUID, Meta> metas(java.util.Collection<UUID> handles) {
        Map<UUID, Meta> found = new HashMap<>();
        if (handles.isEmpty()) {
            return found;
        }
        jdbc.sql("SELECT id, method, browser, os, host(ip_prefix) || '/' || masklen(ip_prefix) AS network"
                        + " FROM authorization_meta WHERE id = ANY(?)")
                .param(handles.toArray(UUID[]::new))
                .query((rs, row) -> found.put(rs.getObject("id", UUID.class), new Meta(
                        Method.valueOf(rs.getString("method")), rs.getString("browser"), rs.getString("os"),
                        rs.getString("network"))))
                .list();
        return found;
    }

    private record Meta(Method method, String browser, String os, String network) {
    }

    /**
     * One live sign-in session.
     *
     * @param id           its public id (for {@code DELETE /api/account/sessions/{id}})
     * @param current      the session of the browser that asked
     * @param method       how it signed in, or {@code null} for a session from before this feature
     * @param browser      e.g. {@code Chrome}, or {@code null}
     * @param os           e.g. {@code Android}, or {@code null}
     * @param network      the sign-in network ({@code 198.51.100.0/24}), or {@code null}
     * @param signedInAt   when it signed in
     * @param lastActiveAt its last request to the sign-in service (a silent renew of the SPA counts)
     * @param expiresAt    when it ends without activity, or at the latest (absolute lifetime)
     */
    public record SessionView(UUID id, boolean current, Method method, String browser, String os, String network,
                              Instant signedInAt, Instant lastActiveAt, Instant expiresAt) {
    }

    /** The sessions and how long a revoked browser's access token may still work. */
    public record Overview(List<SessionView> sessions, long accessTokenTtlSeconds) {
    }

    /** The session repository with its type captured, so sessions can be changed and saved. */
    private static final class Repository<S extends Session> {

        private final FindByIndexNameSessionRepository<S> delegate;

        private Repository(FindByIndexNameSessionRepository<S> delegate) {
            this.delegate = delegate;
        }

        static <S extends Session> Repository<S> of(FindByIndexNameSessionRepository<S> delegate) {
            return new Repository<>(delegate);
        }

        Map<String, S> byPrincipal(UUID accountId) {
            return delegate.findByPrincipalName(accountId.toString());
        }

        void setAttribute(String sessionId, String name, Object value) {
            S session = delegate.findById(sessionId);
            if (session != null) {
                session.setAttribute(name, value);
                delegate.save(session);
            }
        }

        void delete(String sessionId) {
            delegate.deleteById(sessionId);
        }
    }
}
