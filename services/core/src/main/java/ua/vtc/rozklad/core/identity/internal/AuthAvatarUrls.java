package ua.vtc.rozklad.core.identity.internal;

import java.nio.charset.StandardCharsets;
import java.security.InvalidKeyException;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import ua.vtc.rozklad.core.identity.AvatarUrls;

/**
 * {@link AvatarUrls} over the internal accounts API of {@code auth} ({@code GET /accounts?ids=…}, which reports
 * {@code avatarVersion} and {@code avatarHidden}). Versions are cached for {@link #TTL} per account, so a page of a
 * thirty-student roster costs at most one call every five minutes; a hidden photo stops working at once anyway,
 * because hiding changes the version and {@code auth} refuses an old one. The signature is
 * {@code base64url(HMAC-SHA256(key, "<accountId>:<version>"))} without padding, the same as {@code auth}'s
 * {@code AvatarSigner}, with the shared key {@code AVATAR_URL_KEY} ({@code app.identity.avatars.url-key} wins;
 * the development default matches auth's). A blank key signs nothing.
 */
@Service
class AuthAvatarUrls implements AvatarUrls {

    static final Duration TTL = Duration.ofMinutes(5);
    static final int IDS_PER_REQUEST = 100;
    /** A cache larger than every account of a college is cleared rather than grown. */
    static final int MAX_CACHED = 20_000;
    private static final String ALGORITHM = "HmacSHA256";
    private static final Logger log = LoggerFactory.getLogger(AuthAvatarUrls.class);
    private static final ParameterizedTypeReference<List<AvatarJson>> AVATAR_LIST = new ParameterizedTypeReference<>() {
    };

    private final RestClient accounts;
    private final Clock clock;
    private final byte[] key;
    private final String urlPrefix;
    private final Map<UUID, Cached> cache = new ConcurrentHashMap<>();

    @Autowired
    AuthAvatarUrls(@Qualifier(AccountsApiConfig.REST_CLIENT) RestClient accounts, Clock clock,
            @Value("${app.identity.avatars.url-key:${AVATAR_URL_KEY:rozklad-dev-avatar-url-key-not-for-production}}")
            String key,
            @Value("${app.identity.avatars.url-prefix:/auth/avatars/}") String urlPrefix) {
        this.accounts = accounts;
        this.clock = clock;
        this.key = key == null || key.isBlank() ? null : key.strip().getBytes(StandardCharsets.UTF_8);
        this.urlPrefix = urlPrefix.endsWith("/") ? urlPrefix : urlPrefix + "/";
    }

    @Override
    public Map<UUID, String> urlsFor(Collection<UUID> accountIds) {
        if (key == null || accountIds == null || accountIds.isEmpty()) {
            return Map.of();
        }
        Set<UUID> wanted = accountIds.stream().filter(Objects::nonNull).collect(Collectors.toCollection(LinkedHashSet::new));
        Instant now = clock.instant();
        List<UUID> stale = wanted.stream().filter(id -> !fresh(cache.get(id), now)).toList();
        if (!stale.isEmpty()) {
            load(stale, now);
        }
        Map<UUID, String> urls = new HashMap<>();
        for (UUID id : wanted) {
            Cached cached = cache.get(id);
            if (cached != null && cached.version() != null && !cached.hidden()) {
                urls.put(id, urlPrefix + id + "?v=" + cached.version() + "&sig=" + signature(key, id, cached.version()));
            }
        }
        return urls;
    }

    /** Asks auth about the accounts in batches; a failed batch keeps whatever was cached before (or nothing). */
    private void load(List<UUID> ids, Instant now) {
        if (cache.size() + ids.size() > MAX_CACHED) {
            cache.values().removeIf(cached -> !fresh(cached, now));
            if (cache.size() + ids.size() > MAX_CACHED) {
                cache.clear();
            }
        }
        for (int from = 0; from < ids.size(); from += IDS_PER_REQUEST) {
            List<UUID> batch = ids.subList(from, Math.min(ids.size(), from + IDS_PER_REQUEST));
            String joined = batch.stream().map(UUID::toString).collect(Collectors.joining(","));
            List<AvatarJson> found;
            try {
                found = accounts.get().uri(uri -> uri.path("/accounts").queryParam("ids", joined).build())
                        .retrieve().body(AVATAR_LIST);
            } catch (RuntimeException unavailable) {
                // фото не головне: сторінка працює з ініціалами, наступний виклик спробує знову
                log.warn("avatar versions of {} accounts not loaded from auth: {}", batch.size(),
                        unavailable.getClass().getSimpleName());
                continue;
            }
            Map<UUID, AvatarJson> byId = new HashMap<>();
            if (found != null) {
                found.stream().filter(json -> json.id() != null).forEach(json -> byId.put(json.id(), json));
            }
            for (UUID id : batch) {
                AvatarJson json = byId.get(id);
                cache.put(id, json == null ? new Cached(null, false, now)
                        : new Cached(json.avatarVersion(), json.avatarHidden(), now));
            }
        }
    }

    private static boolean fresh(Cached cached, Instant now) {
        return cached != null && !cached.loadedAt().plus(TTL).isBefore(now) && !cached.loadedAt().isAfter(now);
    }

    /** Package-visible for the shared test vector with auth's {@code AvatarSigner}. */
    static String signature(byte[] key, UUID accountId, long version) {
        try {
            Mac mac = Mac.getInstance(ALGORITHM);
            mac.init(new SecretKeySpec(key, ALGORITHM));
            byte[] digest = mac.doFinal((accountId + ":" + version).getBytes(StandardCharsets.US_ASCII));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
        } catch (NoSuchAlgorithmException | InvalidKeyException impossible) {
            throw new IllegalStateException("HmacSHA256 is not available", impossible);
        }
    }

    /** The part of auth's {@code AccountDto} this class reads; other fields are ignored. */
    record AvatarJson(UUID id, Long avatarVersion, boolean avatarHidden) {
    }

    private record Cached(Long version, boolean hidden, Instant loadedAt) {
    }
}
