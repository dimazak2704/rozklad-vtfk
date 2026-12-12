package ua.vtc.rozklad.auth.google.classroom;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class GrantCipherTest {

    private static final String KEY = key(1);
    private static final String OTHER_KEY = key(2);
    private static final String TOKEN = "1//refresh-token-synthetic-value";

    @Test
    void sealsAndOpensForTheSameAccountWithoutKeepingThePlainToken() {
        GrantCipher cipher = new GrantCipher(KEY, null, true);
        UUID account = UUID.randomUUID();

        GrantCipher.Sealed sealed = cipher.seal(account, TOKEN);

        assertThat(new String(sealed.value(), StandardCharsets.ISO_8859_1)).doesNotContain(TOKEN);
        assertThat(sealed.keyId()).hasSize(16);
        assertThat(cipher.open(account, sealed.keyId(), sealed.value())).contains(TOKEN);
        // a fresh nonce every time
        assertThat(cipher.seal(account, TOKEN).value()).isNotEqualTo(sealed.value());
    }

    @Test
    void aSealedTokenCopiedToAnotherAccountDoesNotOpen() {
        GrantCipher cipher = new GrantCipher(KEY, null, true);
        GrantCipher.Sealed sealed = cipher.seal(UUID.randomUUID(), TOKEN);

        assertThat(cipher.open(UUID.randomUUID(), sealed.keyId(), sealed.value())).isEmpty();
    }

    @Test
    void aTamperedValueOrAnUnknownKeyDoesNotOpen() {
        GrantCipher cipher = new GrantCipher(KEY, null, true);
        UUID account = UUID.randomUUID();
        GrantCipher.Sealed sealed = cipher.seal(account, TOKEN);
        byte[] tampered = sealed.value().clone();
        tampered[tampered.length - 1] ^= 1;

        assertThat(cipher.open(account, sealed.keyId(), tampered)).isEmpty();
        assertThat(cipher.open(account, "0000000000000000", sealed.value())).isEmpty();
        assertThat(cipher.open(account, sealed.keyId(), new byte[5])).isEmpty();
    }

    @Test
    void afterARotationThePreviousKeyStillOpensAndTheNewOneSeals() {
        UUID account = UUID.randomUUID();
        GrantCipher.Sealed old = new GrantCipher(OTHER_KEY, null, true).seal(account, TOKEN);

        GrantCipher rotated = new GrantCipher(KEY, OTHER_KEY, true);

        assertThat(rotated.open(account, old.keyId(), old.value())).contains(TOKEN);
        assertThat(rotated.seal(account, TOKEN).keyId()).isNotEqualTo(old.keyId());
        assertThat(new GrantCipher(KEY, null, true).open(account, old.keyId(), old.value())).isEmpty();
    }

    @Test
    void withoutAKeyDevelopmentUsesTheDevKeyAndProductionIsOff() {
        assertThat(new GrantCipher(null, null, false).available()).isTrue();
        GrantCipher production = new GrantCipher("  ", null, true);

        assertThat(production.available()).isFalse();
        assertThatThrownBy(() -> production.seal(UUID.randomUUID(), TOKEN)).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void productionRefusesTheDevelopmentKey() {
        String devKey = Base64.getEncoder().encodeToString(sha256(GrantCipher.DEV_KEY_SEED));

        assertThatThrownBy(() -> new GrantCipher(devKey, null, true))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("development key");
        assertThat(new GrantCipher(devKey, null, false).available()).isTrue();
    }

    @Test
    void aMalformedOrShortKeyStopsTheStartWithoutEchoingIt() {
        assertThatThrownBy(() -> new GrantCipher("not base64 !!", null, false))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("GOOGLE_CLASSROOM_TOKEN_KEY")
                .hasMessageNotContaining("not base64");
        String shortKey = Base64.getEncoder().encodeToString(new byte[16]);
        assertThatThrownBy(() -> new GrantCipher(shortKey, null, false))
                .hasMessageContaining("32 bytes").hasMessageNotContaining(shortKey);
        assertThatThrownBy(() -> new GrantCipher(KEY, shortKey, false))
                .hasMessageContaining("GOOGLE_CLASSROOM_TOKEN_KEY_PREVIOUS");
    }

    private static String key(int seed) {
        byte[] bytes = new byte[GrantCipher.KEY_BYTES];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = (byte) (seed * 31 + i);
        }
        return Base64.getEncoder().encodeToString(bytes);
    }

    private static byte[] sha256(String value) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        } catch (Exception impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
