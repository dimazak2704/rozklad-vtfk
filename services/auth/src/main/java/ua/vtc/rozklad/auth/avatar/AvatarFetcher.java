package ua.vtc.rozklad.auth.avatar;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.OptionalLong;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Flow;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Downloads the Google profile picture named by the {@code picture} claim of a Google ID token (ROADMAP 2-6a).
 * Only {@code https} URLs on an allowed host ({@code *.googleusercontent.com} in production) are fetched, anonymously:
 * no cookie, no token, no credentials of anyone, no redirects (a redirect could lead to another host). The whole
 * download has one deadline ({@code timeout}, 2 s) and one size limit ({@code maxBytes}, 512 KB, checked on the
 * {@code Content-Length} and again on every received chunk). Google's default silhouette counts as no photo. The
 * caller re-encodes what comes back ({@link AvatarImages}); this class never interprets the bytes.
 */
public class AvatarFetcher {

    private static final Logger log = LoggerFactory.getLogger(AvatarFetcher.class);

    /** Google's size suffix of a picture URL ({@code …=s96-c}). */
    private static final Pattern SIZE_SUFFIX = Pattern.compile("=s\\d{1,4}(-c)?$");

    private final AvatarProperties properties;
    private final HttpClient http;

    public AvatarFetcher(AvatarProperties properties) {
        this.properties = properties;
        this.http = HttpClient.newBuilder()
                .connectTimeout(properties.timeout())
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    /** What a fetch gave. */
    public sealed interface Result {
    }

    /** The raw bytes of the picture (not yet decoded). */
    public record Fetched(byte[] bytes) implements Result {
    }

    /** Google's default silhouette: the person has no photo. */
    public record Silhouette() implements Result {
    }

    /** The URL is not allowed (scheme, host, port, user info); nothing was requested. */
    public record Refused() implements Result {
    }

    /** The request failed: status, type, size, timeout or the network. Worth trying at the next sign-in. */
    public record Failed(String reason) implements Result {
    }

    public Result fetch(String pictureUrl) {
        Optional<URI> allowed = allowedUri(pictureUrl, properties);
        if (allowed.isEmpty()) {
            return new Refused();
        }
        URI uri = allowed.get();
        if (isDefaultSilhouette(uri)) {
            return new Silhouette();
        }
        HttpRequest request = HttpRequest.newBuilder(sized(uri, properties.size()))
                .timeout(properties.timeout())
                .header("Accept", "image/jpeg,image/png;q=0.9,image/gif;q=0.5")
                .header("User-Agent", "rozklad-auth-avatar")
                .GET()
                .build();
        long limit = properties.maxBytes().toBytes();
        CompletableFuture<HttpResponse<byte[]>> pending = http.sendAsync(request, info -> body(info, limit));
        try {
            HttpResponse<byte[]> response = pending.get(properties.timeout().toMillis(), TimeUnit.MILLISECONDS);
            byte[] bytes = response.body();
            if (bytes == null) {
                return new Failed("status " + response.statusCode() + " or not an image");
            }
            return new Fetched(bytes);
        } catch (TimeoutException slow) {
            pending.cancel(true);
            return new Failed("timeout");
        } catch (ExecutionException failed) {
            Throwable cause = failed.getCause();
            if (cause instanceof HttpTimeoutException) {
                return new Failed("timeout");
            }
            return new Failed(cause instanceof TooLarge ? "too large" : "network: " + simpleName(cause));
        } catch (InterruptedException interrupted) {
            pending.cancel(true);
            Thread.currentThread().interrupt();
            return new Failed("interrupted");
        }
    }

    /**
     * The URL when it may be fetched: absolute, {@code https} (unless switched off for tests), no user info, the
     * default port, and a host that is an allowed host or a subdomain of one.
     */
    static Optional<URI> allowedUri(String value, AvatarProperties properties) {
        if (value == null || value.isBlank() || value.length() > 2048) {
            return Optional.empty();
        }
        URI uri;
        try {
            uri = new URI(value.strip());
        } catch (URISyntaxException malformed) {
            return Optional.empty();
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        boolean schemeAllowed = "https".equals(scheme) || !properties.requireHttps() && "http".equals(scheme);
        if (!uri.isAbsolute() || !schemeAllowed || uri.getRawUserInfo() != null || uri.getHost() == null) {
            return Optional.empty();
        }
        if (properties.requireHttps() && uri.getPort() != -1 && uri.getPort() != 443) {
            return Optional.empty();
        }
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        boolean hostAllowed = properties.allowedHosts().stream()
                .anyMatch(allowed -> host.equals(allowed) || host.endsWith("." + allowed));
        return hostAllowed ? Optional.of(uri) : Optional.empty();
    }

    /** Google's generic picture of an account without a photo (current and legacy URL forms). */
    static boolean isDefaultSilhouette(URI uri) {
        String path = uri.getRawPath() == null ? "" : uri.getRawPath();
        return path.contains("/default-user") || path.contains("/AAAAAAAAAAI/AAAAAAAAAAA/");
    }

    /** Asks Google for the stored size instead of the 96 px of the claim ({@code =s96-c} becomes {@code =s256-c}). */
    static URI sized(URI uri, int size) {
        String value = uri.toString();
        if (uri.getRawQuery() != null || uri.getRawFragment() != null || !SIZE_SUFFIX.matcher(value).find()) {
            return uri;
        }
        return URI.create(SIZE_SUFFIX.matcher(value).replaceFirst("=s" + size + "-c"));
    }

    private static HttpResponse.BodySubscriber<byte[]> body(HttpResponse.ResponseInfo info, long limit) {
        String type = info.headers().firstValue("Content-Type").orElse("").toLowerCase(Locale.ROOT);
        OptionalLong length = info.headers().firstValueAsLong("Content-Length");
        if (info.statusCode() != 200 || !type.startsWith("image/") || length.isPresent() && length.getAsLong() > limit) {
            if (length.isPresent() && length.getAsLong() > limit) {
                log.debug("avatar picture refused: Content-Length {} over {}", length.getAsLong(), limit);
            }
            return new Refusing();
        }
        return new Limited(limit);
    }

    private static String simpleName(Throwable error) {
        return error == null ? "unknown" : error.getClass().getSimpleName();
    }

    /** The body went over the size limit. */
    static final class TooLarge extends RuntimeException {

        TooLarge() {
            super("avatar picture over the size limit", null, false, false);
        }
    }

    /** Collects at most {@code limit} bytes; one byte more cancels the download. */
    static final class Limited implements HttpResponse.BodySubscriber<byte[]> {

        private final long limit;
        private final CompletableFuture<byte[]> result = new CompletableFuture<>();
        private final ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        private Flow.Subscription subscription;

        Limited(long limit) {
            this.limit = limit;
        }

        @Override
        public CompletionStage<byte[]> getBody() {
            return result;
        }

        @Override
        public void onSubscribe(Flow.Subscription subscription) {
            this.subscription = subscription;
            subscription.request(Long.MAX_VALUE);
        }

        @Override
        public void onNext(List<ByteBuffer> items) {
            if (result.isDone()) {
                return;
            }
            for (ByteBuffer item : items) {
                if (bytes.size() + (long) item.remaining() > limit) {
                    subscription.cancel();
                    result.completeExceptionally(new TooLarge());
                    return;
                }
                byte[] chunk = new byte[item.remaining()];
                item.get(chunk);
                bytes.writeBytes(chunk);
            }
        }

        @Override
        public void onError(Throwable throwable) {
            result.completeExceptionally(throwable);
        }

        @Override
        public void onComplete() {
            result.complete(bytes.toByteArray());
        }
    }

    /** Reads nothing: the status, type or announced size already decided. */
    static final class Refusing implements HttpResponse.BodySubscriber<byte[]> {

        private final CompletableFuture<byte[]> result = new CompletableFuture<>();

        @Override
        public CompletionStage<byte[]> getBody() {
            return result;
        }

        @Override
        public void onSubscribe(Flow.Subscription subscription) {
            subscription.cancel();
            result.complete(null);
        }

        @Override
        public void onNext(List<ByteBuffer> items) {
            // скасовано в onSubscribe
        }

        @Override
        public void onError(Throwable throwable) {
            result.complete(null);
        }

        @Override
        public void onComplete() {
            result.complete(null);
        }
    }
}
