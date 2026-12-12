package ua.vtc.rozklad.auth.session;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** Browser and system words of common user agents; the order of the checks matters. */
class UserAgentsTest {

    @Test
    void commonBrowsersAndSystems() {
        assertThat(UserAgents.parse("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) "
                + "Chrome/131.0.0.0 Mobile Safari/537.36")).isEqualTo(new UserAgents.Device("Chrome", "Android"));
        assertThat(UserAgents.parse("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 "
                + "(KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"))
                .isEqualTo(new UserAgents.Device("Safari", "iOS"));
        assertThat(UserAgents.parse("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
                + "Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0")).isEqualTo(new UserAgents.Device("Edge", "Windows"));
        assertThat(UserAgents.parse("Mozilla/5.0 (Macintosh; Intel Mac OS X 14.6; rv:133.0) Gecko/20100101 "
                + "Firefox/133.0")).isEqualTo(new UserAgents.Device("Firefox", "macOS"));
        assertThat(UserAgents.parse("Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) "
                + "SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36"))
                .isEqualTo(new UserAgents.Device("Samsung Internet", "Android"));
        assertThat(UserAgents.parse("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like "
                + "Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1")).isEqualTo(new UserAgents.Device("Chrome", "iPadOS"));
        assertThat(UserAgents.parse("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/131 "
                + "Safari/537.36")).isEqualTo(new UserAgents.Device("Chrome", "ChromeOS"));
    }

    @Test
    void unknownAgentsGiveNothing() {
        assertThat(UserAgents.parse(null)).isEqualTo(new UserAgents.Device(null, null));
        assertThat(UserAgents.parse("  ")).isEqualTo(new UserAgents.Device(null, null));
        assertThat(UserAgents.parse("Java-http-client/25")).isEqualTo(new UserAgents.Device(null, null));
        assertThat(UserAgents.parse("x".repeat(10_000))).isEqualTo(new UserAgents.Device(null, null));
    }
}
