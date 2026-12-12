package ua.vtc.rozklad.auth.claim;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HexFormat;
import org.junit.jupiter.api.Test;

/** The canonical form and hash of a claim code; the vector is the same in core's {@code ClaimCodeTest}. */
class ClaimCodesTest {

    /** SHA-256 of {@code 7KD2MQX4PA}: core sends this hash for that code. */
    static final String VECTOR_HASH = "a5ae5dbda3091e97b770fcb9b976b44976099f70a918ff5827e66105d6f74496";

    @Test
    void whatPeopleTypeIsNormalisedTheCrockfordWay() {
        assertThat(ClaimCodes.normalise("7KD2M-QX4PA")).hasValue("7KD2MQX4PA");
        assertThat(ClaimCodes.normalise(" 7kd2m qx4pa ")).hasValue("7KD2MQX4PA");
        assertThat(ClaimCodes.normalise("O1LI0-ABCDE")).hasValue("01110ABCDE");
    }

    @Test
    void anythingElseIsNotACode() {
        assertThat(ClaimCodes.normalise(null)).isEmpty();
        assertThat(ClaimCodes.normalise("")).isEmpty();
        assertThat(ClaimCodes.normalise("7KD2MQX4P")).isEmpty();
        assertThat(ClaimCodes.normalise("7KD2MQX4PAB")).isEmpty();
        // U не входить в абетку Crockford, кирилиця теж
        assertThat(ClaimCodes.normalise("7KD2MQX4PU")).isEmpty();
        assertThat(ClaimCodes.normalise("7КD2MQX4PA")).isEmpty();
        assertThat(ClaimCodes.normalise("7".repeat(41))).isEmpty();
    }

    @Test
    void theHashIsTheSharedVector() {
        assertThat(HexFormat.of().formatHex(ClaimCodes.hash("7KD2MQX4PA"))).isEqualTo(VECTOR_HASH);
        assertThat(ClaimCodes.parseHash(VECTOR_HASH)).get().isEqualTo(ClaimCodes.hash("7KD2MQX4PA"));
        assertThat(ClaimCodes.parseHash(VECTOR_HASH.toUpperCase())).isEmpty();
        assertThat(ClaimCodes.parseHash("abc")).isEmpty();
    }
}
