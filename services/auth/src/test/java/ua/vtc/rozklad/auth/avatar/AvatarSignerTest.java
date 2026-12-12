package ua.vtc.rozklad.auth.avatar;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;
import org.junit.jupiter.api.Test;

/** The URL signature core and auth share, its rotation and its refusals. */
class AvatarSignerTest {

    private static final UUID STUDENT = UUID.fromString("a0000000-0000-4000-8000-000000000101");
    /** HMAC-SHA256("test-avatar-url-key", "<id>:3"), base64url; core's AvatarUrlsTest checks the same vector. */
    private static final String VECTOR = "SfZKLUdaodRBEEvtw8cOSv4HhwvMaqxwDGzlGixcjno";

    @Test
    void theSignatureMatchesTheSharedVector() {
        AvatarSigner signer = new AvatarSigner("test-avatar-url-key", null);

        assertThat(signer.sign(STUDENT, 3)).isEqualTo(VECTOR);
        assertThat(signer.verify(STUDENT, 3, VECTOR)).isTrue();
    }

    @Test
    void aTamperedSignatureAnotherVersionOrAccountIsRefused() {
        AvatarSigner signer = new AvatarSigner("test-avatar-url-key", null);

        assertThat(signer.verify(STUDENT, 4, VECTOR)).isFalse();
        assertThat(signer.verify(UUID.randomUUID(), 3, VECTOR)).isFalse();
        assertThat(signer.verify(STUDENT, 3, VECTOR.substring(0, 42) + "A")).isFalse();
        assertThat(signer.verify(STUDENT, 3, "")).isFalse();
        assertThat(signer.verify(STUDENT, 3, null)).isFalse();
        assertThat(signer.verify(STUDENT, 3, "x".repeat(200))).isFalse();
    }

    @Test
    void duringARotationOldUrlsStayValidAndNewOnesUseTheNewKey() {
        AvatarSigner rotated = new AvatarSigner("a-brand-new-avatar-url-key-0123456789", "test-avatar-url-key");

        assertThat(rotated.verify(STUDENT, 3, VECTOR)).isTrue();
        assertThat(rotated.sign(STUDENT, 3)).isNotEqualTo(VECTOR);
        assertThat(rotated.verify(STUDENT, 3, rotated.sign(STUDENT, 3))).isTrue();
        assertThat(new AvatarSigner("a-brand-new-avatar-url-key-0123456789", null).verify(STUDENT, 3, VECTOR))
                .isFalse();
    }

    @Test
    void withoutAKeyNothingIsSignedOrAccepted() {
        AvatarSigner none = new AvatarSigner("  ", null);

        assertThat(none.enabled()).isFalse();
        assertThat(none.sign(STUDENT, 3)).isNull();
        assertThat(none.verify(STUDENT, 3, VECTOR)).isFalse();
    }
}
