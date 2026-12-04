package ua.vtc.rozklad.auth.config;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.net.URI;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.util.StringUtils;
import org.springframework.validation.annotation.Validated;

/**
 * Configuration of the sign-in service ({@code app.auth.*}). Every value comes from the environment;
 * {@code application.yml} holds the development defaults.
 *
 * @param issuer the one fixed issuer of this environment, e.g. {@code http://localhost:8088/auth}
 * @param publicWebUrl the site, for «До розкладу» and the default target after a direct sign-in
 * @param webOrigins origins of the SPA; each gets its callback, silent-renew and post-logout URIs
 * @param corsOrigins origins allowed to call the protocol endpoints from a browser
 * @param cliEnabled whether the public client {@code rozklad-cli} (scripts, e2e) exists
 * @param lanDev {@code ROZKLAD_LAN_DEV}: the development stand opened to phones on the local network
 *     ({@link #lanDevelopment()})
 */
@Validated
@ConfigurationProperties("app.auth")
public record AuthServerProperties(
        @NotNull URI issuer,
        @NotNull URI publicWebUrl,
        @DefaultValue List<URI> webOrigins,
        @DefaultValue List<String> corsOrigins,
        boolean cliEnabled,
        @Valid @NotNull Tokens tokens,
        @DefaultValue Map<String, ServiceClient> serviceClients,
        @Valid @NotNull SigningKey signingKey,
        @Valid @NotNull Session session,
        @Valid @NotNull Lockout lockout,
        @Valid @NotNull Password password,
        @NotNull Bootstrap bootstrap,
        @NotNull DemoSeed demoSeed,
        boolean lanDev) {

    /**
     * True for an {@code https} issuer: production rules apply (startup guards, no dev shortcuts). The one
     * exception is the development LAN mode, {@link #lanDevelopment()}.
     */
    public boolean secure() {
        return https() && !lanDevelopment();
    }

    /**
     * The development stand opened to phones on the local network ({@code scripts/dev-stack.sh up --lan}): the
     * switch {@code ROZKLAD_LAN_DEV} is on and the issuer is https on a private IPv4 address (10/8, 172.16/12,
     * 192.168/16). Phones need https for PKCE, and a private address cannot get a public certificate, so this is
     * never a production server. A domain or a public address never counts, whatever the switch says: ProdGuard
     * refuses that combination.
     */
    public boolean lanDevelopment() {
        return lanDev && https() && isPrivateIpv4(issuer.getHost());
    }

    private boolean https() {
        return "https".equalsIgnoreCase(issuer.getScheme());
    }

    /** A literal private IPv4 address; a name (even {@code 192.168.1.1.example.com}) never is. */
    static boolean isPrivateIpv4(String host) {
        if (host == null || !host.matches("\\d{1,3}(\\.\\d{1,3}){3}")) {
            return false;
        }
        int[] octets = new int[4];
        String[] parts = host.split("\\.");
        for (int i = 0; i < 4; i++) {
            octets[i] = Integer.parseInt(parts[i]);
            if (octets[i] > 255) {
                return false;
            }
        }
        return octets[0] == 10
                || (octets[0] == 172 && octets[1] >= 16 && octets[1] <= 31)
                || (octets[0] == 192 && octets[1] == 168);
    }

    /** The issuer without a trailing slash, as it appears in {@code iss}. */
    public String issuerValue() {
        String value = issuer.toString();
        return value.endsWith("/") ? value.substring(0, value.length() - 1) : value;
    }

    public record Tokens(
            @NotNull Duration webAccess,
            @NotNull Duration cliAccess,
            @NotNull Duration serviceAccess,
            @NotNull Duration authorizationCode) {
    }

    /** A confidential {@code client_credentials} client; an empty secret means "not registered". */
    public record ServiceClient(String secret, @DefaultValue Set<String> roles, @DefaultValue Set<String> scopes) {

        public boolean configured() {
            return StringUtils.hasText(secret);
        }
    }

    public record SigningKey(String file, String keyId, String previousPublicKeyFile, String previousKeyId) {
    }

    /** Absolute session lifetime; the idle timeout is {@code spring.session.timeout}. */
    public record Session(@NotNull Duration maxLifetime) {
    }

    /**
     * Thresholds of {@code LoginThrottleFilter} (DESIGN §4.3).
     *
     * @param sharedNetworks CIDRs whose one public address is shared by many people (the college NAT): there the
     *        network throttle is off and the lockout key is (identifier, network, browser session), so one student
     *        cannot lock every password sign-in or one teacher out of the whole college
     * @param concurrentPasswordChecks BCrypt checks of the sign-in form that may run at the same time; the rest wait
     *        a few seconds and are then refused as throttled, so a burst cannot pin the CPU
     */
    public record Lockout(
            @Min(1) int maxFailures,
            @NotNull Duration window,
            @NotNull Duration baseDelay,
            @NotNull Duration maxDelay,
            @Min(1) int slowdownFailures,
            @NotNull Duration slowdownWindow,
            @NotNull Duration slowdownDelay,
            @Min(1) int networkDistinctIdentifiers,
            @NotNull Duration networkWindow,
            @DefaultValue List<String> sharedNetworks,
            @DefaultValue("4") @Min(1) int concurrentPasswordChecks) {
    }

    public record Password(@Min(8) int minLength) {
    }

    /** First admin and break-glass repair (DESIGN §4.10). */
    public record Bootstrap(String username, String email, String password, boolean force) {

        public boolean configured() {
            return StringUtils.hasText(password) && (StringUtils.hasText(username) || StringUtils.hasText(email));
        }
    }

    /**
     * Demo accounts with the fixed ids core's demo links use.
     *
     * @param enabled the local stand: every account of {@code accounts} with its own short password (http issuer
     *        only, {@code DemoSeed})
     * @param serverTeacherPassword the defense on the server: the TEACHER accounts of {@code accounts} with this
     *        password, marked {@code demo}; empty turns them off ({@code ServerDemoAccounts}, https issuer only)
     */
    public record DemoSeed(boolean enabled, String serverTeacherPassword, @DefaultValue List<DemoAccount> accounts) {
    }

    public record DemoAccount(UUID id, String username, String email, String displayName, String role,
            String password) {
    }
}
