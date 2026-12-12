package ua.vtc.rozklad.auth.avatar;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.util.unit.DataSize;
import ua.vtc.rozklad.auth.support.PictureServer;
import ua.vtc.rozklad.auth.support.PictureServer.Reply;

/**
 * Which picture URLs are fetched at all, and how a fetch ends: the host rule of production (no request to any other
 * host), the size limit on the announced and on the received length, the deadline, no redirects.
 */
class AvatarFetcherTest {

    private static final AvatarProperties PRODUCTION = properties(List.of(AvatarProperties.GOOGLE_HOST), true,
            Duration.ofSeconds(2));

    private static PictureServer pictures;

    @BeforeAll
    static void startPictures() {
        pictures = PictureServer.start();
    }

    @AfterAll
    static void stopPictures() {
        pictures.close();
    }

    @Test
    void onlyHttpsOnGooglesPictureHostIsAllowed() {
        assertThat(AvatarFetcher.allowedUri("https://lh3.googleusercontent.com/a/ACg8ocK=s96-c", PRODUCTION))
                .isPresent();
        assertThat(AvatarFetcher.allowedUri("https://googleusercontent.com/a/x", PRODUCTION)).isPresent();
        assertThat(AvatarFetcher.allowedUri("https://LH3.GoogleUserContent.com/a/x", PRODUCTION)).isPresent();
        assertThat(AvatarFetcher.allowedUri("https://lh3.googleusercontent.com:443/a/x", PRODUCTION)).isPresent();

        for (String refused : List.of(
                "http://lh3.googleusercontent.com/a/x",
                "https://lh3.googleusercontent.com.evil.example/a/x",
                "https://evilgoogleusercontent.com/a/x",
                "https://evil.example/lh3.googleusercontent.com/a/x",
                "https://user:pass@lh3.googleusercontent.com/a/x",
                "https://lh3.googleusercontent.com:8443/a/x",
                "file:///etc/passwd",
                "//lh3.googleusercontent.com/a/x",
                "https://169.254.169.254/latest/meta-data",
                "not a url",
                "")) {
            assertThat(AvatarFetcher.allowedUri(refused, PRODUCTION)).as(refused).isEmpty();
        }
        assertThat(AvatarFetcher.allowedUri(null, PRODUCTION)).isEmpty();
        assertThat(AvatarFetcher.allowedUri("https://lh3.googleusercontent.com/" + "a".repeat(2100), PRODUCTION))
                .isEmpty();
    }

    @Test
    void anotherHostIsRefusedWithoutAnyRequest() {
        AvatarFetcher fetcher = new AvatarFetcher(PRODUCTION);

        assertThat(fetcher.fetch(pictures.url("/elsewhere.jpg"))).isInstanceOf(AvatarFetcher.Refused.class);
        assertThat(pictures.hits("/elsewhere.jpg")).isZero();
    }

    @Test
    void googlesSilhouetteIsNoPhotoAndIsNotDownloaded() {
        AvatarFetcher fetcher = new AvatarFetcher(PRODUCTION);

        assertThat(fetcher.fetch("https://lh3.googleusercontent.com/a/default-user=s96-c"))
                .isInstanceOf(AvatarFetcher.Silhouette.class);
        assertThat(fetcher.fetch("https://lh3.googleusercontent.com/-XdUIqdMkCWA/AAAAAAAAAAI/AAAAAAAAAAA/4252rscbv5M/photo.jpg"))
                .isInstanceOf(AvatarFetcher.Silhouette.class);
    }

    @Test
    void theClaimSizeIsReplacedByTheStoredSize() {
        assertThat(AvatarFetcher.sized(URI.create("https://lh3.googleusercontent.com/a/ACg8oc=s96-c"), 256))
                .hasToString("https://lh3.googleusercontent.com/a/ACg8oc=s256-c");
        assertThat(AvatarFetcher.sized(URI.create("https://lh3.googleusercontent.com/a/ACg8oc=s96"), 256))
                .hasToString("https://lh3.googleusercontent.com/a/ACg8oc=s256-c");
        assertThat(AvatarFetcher.sized(URI.create("https://lh3.googleusercontent.com/a/photo.jpg"), 256))
                .hasToString("https://lh3.googleusercontent.com/a/photo.jpg");
        assertThat(AvatarFetcher.sized(URI.create("https://lh3.googleusercontent.com/a/x=s96-c?sz=50"), 256))
                .hasToString("https://lh3.googleusercontent.com/a/x=s96-c?sz=50");
    }

    @Test
    void anImageOfAnAllowedHostIsFetched() {
        byte[] image = PictureServer.jpeg(300, 200);
        pictures.reply("/ok.jpg", Reply.image(image));

        AvatarFetcher.Result result = local(Duration.ofSeconds(2)).fetch(pictures.url("/ok.jpg"));

        assertThat(result).isInstanceOfSatisfying(AvatarFetcher.Fetched.class,
                fetched -> assertThat(fetched.bytes()).isEqualTo(image));
    }

    @Test
    void anAnnouncedOrAReceivedSizeOverTheLimitIsRefused() {
        byte[] big = new byte[600 * 1024];
        pictures.reply("/big.jpg", Reply.image(big));
        pictures.reply("/big-chunked.jpg", new Reply(200, "image/jpeg", big, 0, null, true));
        AvatarFetcher fetcher = local(Duration.ofSeconds(2));

        assertThat(fetcher.fetch(pictures.url("/big.jpg"))).isInstanceOf(AvatarFetcher.Failed.class);
        assertThat(fetcher.fetch(pictures.url("/big-chunked.jpg")))
                .isInstanceOfSatisfying(AvatarFetcher.Failed.class,
                        failed -> assertThat(failed.reason()).isEqualTo("too large"));
    }

    @Test
    void anErrorStatusAnotherTypeAndARedirectAreFailures() {
        pictures.reply("/html", new Reply(200, "text/html", "<html></html>".getBytes(), 0, null, false));
        pictures.reply("/moved.jpg", new Reply(302, "text/plain", new byte[0], 0, "http://169.254.169.254/x", false));
        AvatarFetcher fetcher = local(Duration.ofSeconds(2));

        assertThat(fetcher.fetch(pictures.url("/missing.jpg"))).isInstanceOf(AvatarFetcher.Failed.class);
        assertThat(fetcher.fetch(pictures.url("/html"))).isInstanceOf(AvatarFetcher.Failed.class);
        assertThat(fetcher.fetch(pictures.url("/moved.jpg"))).isInstanceOf(AvatarFetcher.Failed.class);
    }

    @Test
    void aSlowHostIsGivenUpAtTheDeadline() {
        pictures.reply("/slow.jpg", new Reply(200, "image/jpeg", PictureServer.jpeg(10, 10), 3_000, null, false));
        long started = System.nanoTime();

        AvatarFetcher.Result result = local(Duration.ofMillis(300)).fetch(pictures.url("/slow.jpg"));

        assertThat(result).isInstanceOfSatisfying(AvatarFetcher.Failed.class,
                failed -> assertThat(failed.reason()).isEqualTo("timeout"));
        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(2));
    }

    private static AvatarFetcher local(Duration timeout) {
        return new AvatarFetcher(properties(List.of("127.0.0.1"), false, timeout));
    }

    static AvatarProperties properties(List<String> hosts, boolean requireHttps, Duration timeout) {
        return new AvatarProperties("test-avatar-url-key", null, hosts, requireHttps, DataSize.ofKilobytes(512),
                timeout, 256, 4096);
    }
}
