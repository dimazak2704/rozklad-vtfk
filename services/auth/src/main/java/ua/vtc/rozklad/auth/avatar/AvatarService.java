package ua.vtc.rozklad.auth.avatar;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Instant;
import java.util.Arrays;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.auth.config.AuthServerProperties;

/**
 * Avatars of accounts (P-02, DEC-08): cached here from the Google {@code picture} claim, served by signed,
 * version-keyed URLs ({@link AvatarController}), hidden or removed by the person ({@link OwnAvatarController}).
 * Who may see whose photo is decided by core before it hands out a URL ({@code AvatarUrls}); auth checks only the
 * signature, the version and the hide switch.
 */
@Service
public class AvatarService {

    private static final Logger log = LoggerFactory.getLogger(AvatarService.class);

    private final AvatarStore store;
    private final AvatarFetcher fetcher;
    private final AvatarSigner signer;
    private final AvatarProperties properties;
    private final Clock clock;
    private final String urlPrefix;

    AvatarService(AvatarStore store, AvatarFetcher fetcher, AvatarSigner signer, AvatarProperties properties,
            AuthServerProperties server, Clock clock) {
        this.store = store;
        this.fetcher = fetcher;
        this.signer = signer;
        this.properties = properties;
        this.clock = clock;
        this.urlPrefix = urlPrefix(server.issuerValue());
    }

    /**
     * After a Google sign-in: fetches the picture of the {@code picture} claim when it differs from the one handled
     * last time. Google's silhouette removes the stored photo. A failed fetch keeps whatever is stored and is tried
     * again at the next sign-in. Never throws: an avatar must not stop anyone from signing in.
     */
    public void refreshFromGoogle(UUID accountId, String pictureUrl) {
        if (pictureUrl == null || pictureUrl.isBlank()) {
            return;
        }
        try {
            byte[] source = sha256(pictureUrl.strip());
            Optional<AvatarStore.State> state = store.state(accountId);
            if (state.isPresent() && Arrays.equals(state.get().sourceHash(), source)) {
                return;
            }
            AvatarFetcher.Result result = fetcher.fetch(pictureUrl);
            Instant now = clock.instant();
            switch (result) {
                case AvatarFetcher.Fetched fetched -> {
                    Optional<byte[]> jpeg = AvatarImages.reencode(fetched.bytes(), properties.size(),
                            properties.maxSourceDimension());
                    if (jpeg.isEmpty()) {
                        log.info("avatar of account {} not stored: the picture is not a readable image", accountId);
                        store.clearImage(accountId, source, now);
                        return;
                    }
                    store.storeImage(accountId, jpeg.get(), source, now);
                    log.info("avatar of account {} stored from Google ({} bytes)", accountId, jpeg.get().length);
                }
                case AvatarFetcher.Silhouette silhouette -> store.clearImage(accountId, source, now);
                case AvatarFetcher.Refused refused ->
                        log.warn("avatar of account {} not fetched: the picture host is not allowed", accountId);
                case AvatarFetcher.Failed failed ->
                        log.info("avatar of account {} not fetched: {}", accountId, failed.reason());
            }
        } catch (RuntimeException unexpected) {
            log.warn("avatar of account {} not refreshed", accountId, unexpected);
        }
    }

    /** One's own avatar for the profile. */
    public OwnAvatar own(UUID accountId) {
        return store.state(accountId).map(state -> toOwn(accountId, state)).orElse(OwnAvatar.none());
    }

    /**
     * Shows or hides one's photo; {@code version} is the avatar version the page last read (0 before anything was
     * stored).
     *
     * @throws AvatarRefusal 400 without {@code hidden} or {@code version}, 409 when the version is stale
     */
    @Transactional
    public OwnAvatar setHidden(UUID accountId, Boolean hidden, Long version) {
        if (hidden == null) {
            throw new AvatarRefusal(AvatarRefusal.Problem.HIDDEN_REQUIRED);
        }
        if (version == null || version < 0) {
            throw new AvatarRefusal(AvatarRefusal.Problem.VERSION_REQUIRED);
        }
        Optional<AvatarStore.State> current = store.state(accountId);
        long currentVersion = current.map(AvatarStore.State::version).orElse(0L);
        if (currentVersion != version) {
            throw new AvatarRefusal(AvatarRefusal.Problem.VERSION_CONFLICT);
        }
        if (current.isPresent() && current.get().hidden() == hidden) {
            return toOwn(accountId, current.get());
        }
        if (!store.setHidden(accountId, hidden, version, clock.instant())) {
            throw new AvatarRefusal(AvatarRefusal.Problem.VERSION_CONFLICT);
        }
        log.info("avatar of account {} is now {}", accountId, hidden ? "hidden" : "shown");
        return own(accountId);
    }

    /** Removes the stored photo (idempotent); the same Google picture is not fetched again, a new one is. */
    @Transactional
    public OwnAvatar delete(UUID accountId) {
        store.clearImage(accountId, null, clock.instant());
        return own(accountId);
    }

    /** The JPEG behind a signed URL, or empty for a bad signature, another version, a hidden or missing photo. */
    public Optional<byte[]> image(UUID accountId, long version, String signature) {
        if (version < 1 || !signer.verify(accountId, version, signature)) {
            return Optional.empty();
        }
        return store.visibleImage(accountId, version);
    }

    /** The signed same-origin URL of a version, or {@code null} without a key. */
    String urlOf(UUID accountId, long version) {
        String signature = signer.sign(accountId, version);
        return signature == null ? null : urlPrefix + accountId + "?v=" + version + "&sig=" + signature;
    }

    private OwnAvatar toOwn(UUID accountId, AvatarStore.State state) {
        String url = state.hasImage() && !state.hidden() ? urlOf(accountId, state.version()) : null;
        return new OwnAvatar(state.hasImage(), state.hidden(), state.version(), url, state.updatedAt());
    }

    /** {@code /auth/avatars/}: the path of the issuer (the context path seen by the browser) plus {@code /avatars/}. */
    static String urlPrefix(String issuer) {
        String path = java.net.URI.create(issuer).getRawPath();
        if (path == null || path.isEmpty() || "/".equals(path)) {
            return "/avatars/";
        }
        return (path.endsWith("/") ? path.substring(0, path.length() - 1) : path) + "/avatars/";
    }

    static byte[] sha256(String value) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /**
     * One's own avatar.
     *
     * @param hasPhoto  a photo is stored
     * @param hidden    «Приховати моє фото» is on
     * @param version   the avatar version, to send back with a visibility change (0 before anything was stored)
     * @param url       the signed URL of the photo, {@code null} without a photo, when hidden or without a key
     * @param updatedAt the last change, or {@code null}
     */
    public record OwnAvatar(boolean hasPhoto, boolean hidden, long version, String url, Instant updatedAt) {

        static OwnAvatar none() {
            return new OwnAvatar(false, false, 0, null, null);
        }
    }
}
