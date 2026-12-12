package ua.vtc.rozklad.core.shared.sse;

import java.io.IOException;
import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Predicate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import ua.vtc.rozklad.core.shared.error.ProblemTypes;
import ua.vtc.rozklad.core.shared.security.CurrentUser;
import ua.vtc.rozklad.core.shared.security.Roles;
import ua.vtc.rozklad.core.shared.time.StandClock;

/**
 * Keeps open SSE connections and pushes realtime events to a user, a role or everybody. Sends a
 * {@value SseEventTypes#PING} every 25 s so proxies keep the connection and dead clients are
 * dropped. For ADMIN, TEACHER and STUDENT sessions: whatever goes to everybody reaches students too, so never put
 * private data (absence reasons) into events.
 * <p>
 * A stream lives no longer than the access token it was opened with (at most 30 min): the roles are read
 * once, at subscribe, so a revoked account or a removed role stops receiving events when the token expires,
 * and the client reconnects with a fresh token. Every stream holds a connection through the proxies, so the
 * streams are capped in two separate pools, and a full pool answers 503:
 * <ul>
 *   <li>staff (an account with ADMIN or TEACHER, whatever else it has): {@value #MAX_STREAMS_PER_STAFF} per
 *       account (429 above that), {@value #MAX_STAFF_STREAMS} together;</li>
 *   <li>students (every other account): {@value #MAX_STREAMS_PER_STUDENT} per account,
 *       {@value #MAX_STUDENT_STREAMS} together.</li>
 * </ul>
 * Students can never take the connections the dispatcher and the teachers need for change requests, absences
 * and generation progress, and one abused session of either kind cannot take those the public site needs.
 * Streams that a reload or a closed tab left behind do not count: every subscribe probes the account's
 * streams first, and a write that fails drops the stream. A reload is caught for sure through the tab id the
 * client sends ({@code X-Tab-Id}, kept in the tab's session storage): a new stream of the same account and tab
 * replaces the old one, which gets {@value SseEventTypes#STREAM_REPLACED} and ends. A tab duplicated by the
 * browser copies the id; it takes a new one on that event, so two tabs do not keep replacing each other.
 */
@Component
public class SseBroadcaster {

    static final Duration EMITTER_TIMEOUT = Duration.ofMinutes(30);
    /** A token the decoder still accepts within its clock skew gets a stream that closes at once. */
    static final Duration MIN_EMITTER_TIMEOUT = Duration.ofSeconds(1);
    static final long HEARTBEAT_MILLIS = 25_000;
    /** Open tabs of one staff account; a user with more tabs gets live updates in the first ten. */
    static final int MAX_STREAMS_PER_STAFF = 10;
    static final int MAX_STAFF_STREAMS = 1000;
    /** A student has a phone and maybe a laptop: live updates in three tabs at most. */
    static final int MAX_STREAMS_PER_STUDENT = 3;
    static final int MAX_STUDENT_STREAMS = 1000;
    private static final long RECONNECT_MILLIS = 5_000;
    private static final String RETRY_AFTER_SECONDS = "30";

    private static final Logger log = LoggerFactory.getLogger(SseBroadcaster.class);

    private final Map<UUID, Subscriber> subscribers = new ConcurrentHashMap<>();
    /** Serializes the limit check with the registration; sending and removal do not take it. */
    private final Object registration = new Object();
    private final Clock clock;
    private final Clock realClock;

    public SseBroadcaster(Clock clock) {
        this.clock = clock;
        this.realClock = StandClock.real(clock); // токен спливає в реальному часі, не в часі стенда
    }

    /**
     * Registers a connection of the user until {@code tokenExpiresAt} (at most 30 min; without an expiry
     * 30 min); the client reconnects after the timeout automatically.
     *
     * @throws ErrorResponseException 429 when the account already has its per-account number of streams,
     *                                503 when the pool of the account (staff or students) is full
     */
    public SseEmitter subscribe(CurrentUser user, Instant tokenExpiresAt) {
        return subscribe(user, tokenExpiresAt, null);
    }

    /**
     * Like {@link #subscribe(CurrentUser, Instant)}, but an open stream of the same account and {@code tabId} (a
     * reload of the tab) is replaced instead of counted: it gets {@value SseEventTypes#STREAM_REPLACED} and ends.
     *
     * @param tabId the tab's id from the client, {@code null} when it sent none
     */
    public SseEmitter subscribe(CurrentUser user, Instant tokenExpiresAt, UUID tabId) {
        SseEmitter emitter = new SseEmitter(timeout(tokenExpiresAt).toMillis());
        boolean staff = isStaff(user.roles());
        Subscriber subscriber = new Subscriber(UUID.randomUUID(), user.id(), tabId, user.roles(), staff, emitter);
        int poolLimit = staff ? MAX_STAFF_STREAMS : MAX_STUDENT_STREAMS;
        int accountLimit = staff ? MAX_STREAMS_PER_STAFF : MAX_STREAMS_PER_STUDENT;
        probeStreamsOf(user.id());
        List<Subscriber> replaced = new ArrayList<>();
        try {
            synchronized (registration) {
                if (tabId != null) {
                    subscribers.values().stream()
                            .filter(other -> Objects.equals(other.userId(), user.id()) && tabId.equals(other.tabId()))
                            .forEach(replaced::add);
                    replaced.forEach(old -> subscribers.remove(old.id()));
                }
                long pool = subscribers.values().stream().filter(other -> other.staff() == staff).count();
                if (pool >= poolLimit) {
                    log.warn("SSE refused for {}: {} {} streams are open", user.username(), pool,
                            staff ? "staff" : "student");
                    throw refused(HttpStatus.SERVICE_UNAVAILABLE, ProblemTypes.SERVICE_UNAVAILABLE,
                            "Живі оновлення тимчасово недоступні",
                            "Сервер зараз тримає забагато з'єднань живих оновлень. Сторінка підключиться сама.");
                }
                long own = subscribers.values().stream()
                        .filter(other -> Objects.equals(other.userId(), user.id()))
                        .count();
                if (own >= accountLimit) {
                    log.info("SSE refused for {}: {} streams of the account are open", user.username(), own);
                    throw refused(HttpStatus.TOO_MANY_REQUESTS, ProblemTypes.TOO_MANY_REQUESTS, "Забагато вкладок",
                            ("Живі оновлення працюють щонайбільше в %d вкладках одночасно. "
                                    + "Закрийте зайві вкладки, і ця підключиться сама.").formatted(accountLimit));
                }
                subscribers.put(subscriber.id(), subscriber);
            }
        } finally {
            // старий потік вкладки закриваємо й тоді, коли новий не пустили: він уже нікому не потрібен
            replaced.forEach(SseBroadcaster::endReplaced);
        }
        emitter.onCompletion(() -> subscribers.remove(subscriber.id()));
        emitter.onTimeout(() -> {
            subscribers.remove(subscriber.id());
            emitter.complete();
        });
        emitter.onError(error -> subscribers.remove(subscriber.id()));
        send(subscriber, SseEmitter.event().name(SseEventTypes.PING).reconnectTime(RECONNECT_MILLIS)
                .data(pingPayload(), MediaType.APPLICATION_JSON));
        return emitter;
    }

    public void sendToUser(UUID userId, String eventType, Object data) {
        publish(subscriber -> userId.equals(subscriber.userId()), eventType, data);
    }

    public void sendToRole(String role, String eventType, Object data) {
        publish(subscriber -> subscriber.roles().contains(role), eventType, data);
    }

    public void broadcast(String eventType, Object data) {
        publish(subscriber -> true, eventType, data);
    }

    public int subscriberCount() {
        return subscribers.size();
    }

    @Scheduled(fixedRate = HEARTBEAT_MILLIS, initialDelay = HEARTBEAT_MILLIS)
    void heartbeat() {
        broadcast(SseEventTypes.PING, pingPayload());
    }

    /**
     * A closed tab is noticed only when a write to its stream fails, and the first write after the close
     * may still succeed. Probing the account's streams with an SSE comment (clients ignore it) on every
     * subscribe drops the streams that reloads and closed tabs left, so they do not count towards
     * the per-account cap. Done outside {@link #registration}: a slow write blocks only this account.
     */
    private void probeStreamsOf(UUID userId) {
        subscribers.values().stream()
                .filter(other -> Objects.equals(other.userId(), userId))
                .forEach(other -> send(other, SseEmitter.event().comment("")));
    }

    private void publish(Predicate<Subscriber> audience, String eventType, Object data) {
        subscribers.values().stream()
                .filter(audience)
                .forEach(subscriber -> send(subscriber,
                        SseEmitter.event().name(eventType).data(data, MediaType.APPLICATION_JSON)));
    }

    private void send(Subscriber subscriber, SseEmitter.SseEventBuilder event) {
        try {
            subscriber.emitter().send(event);
        } catch (IOException | IllegalStateException disconnected) {
            // клієнт закрив вкладку або з'єднання вже завершене: просто забуваємо підписника
            log.debug("Dropping SSE subscriber {}: {}", subscriber.id(), disconnected.getMessage());
            subscribers.remove(subscriber.id());
            try {
                subscriber.emitter().completeWithError(disconnected);
            } catch (IllegalStateException alreadyCompleted) {
                log.trace("SSE emitter {} was already completed", subscriber.id());
            }
        }
    }

    /** Staff keep their own pool of streams, students theirs. */
    private static boolean isStaff(Set<String> roles) {
        return roles.contains(Roles.ADMIN) || roles.contains(Roles.TEACHER);
    }

    /** Tells the old stream of a reloaded (or duplicated) tab that it is replaced and ends it. */
    private static void endReplaced(Subscriber old) {
        try {
            old.emitter().send(SseEmitter.event().name(SseEventTypes.STREAM_REPLACED)
                    .data("{}", MediaType.APPLICATION_JSON));
            old.emitter().complete();
        } catch (IOException | IllegalStateException gone) {
            // вкладку вже перезавантажено: старе з'єднання мертве, досить його закрити
            log.debug("Replaced SSE subscriber {} is already gone: {}", old.id(), gone.getMessage());
            try {
                old.emitter().completeWithError(gone);
            } catch (IllegalStateException alreadyCompleted) {
                log.trace("SSE emitter {} was already completed", old.id());
            }
        }
    }

    /** Until the token expires, measured in real time (the stand time may be shifted by days). */
    private Duration timeout(Instant tokenExpiresAt) {
        if (tokenExpiresAt == null) {
            return EMITTER_TIMEOUT;
        }
        Duration left = Duration.between(realClock.instant(), tokenExpiresAt);
        if (left.compareTo(MIN_EMITTER_TIMEOUT) < 0) {
            return MIN_EMITTER_TIMEOUT;
        }
        return left.compareTo(EMITTER_TIMEOUT) < 0 ? left : EMITTER_TIMEOUT;
    }

    private static ErrorResponseException refused(HttpStatus status, URI type, String title, String detail) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, detail);
        body.setType(type);
        body.setTitle(title);
        ErrorResponseException refused = new ErrorResponseException(status, body, null);
        refused.getHeaders().set(HttpHeaders.RETRY_AFTER, RETRY_AFTER_SECONDS);
        return refused;
    }

    private Map<String, String> pingPayload() {
        return Map.of("at", clock.instant().toString());
    }

    record Subscriber(UUID id, UUID userId, UUID tabId, Set<String> roles, boolean staff, SseEmitter emitter) {
    }
}
