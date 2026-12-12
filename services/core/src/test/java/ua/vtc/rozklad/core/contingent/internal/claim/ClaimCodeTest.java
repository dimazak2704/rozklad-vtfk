package ua.vtc.rozklad.core.contingent.internal.claim;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** Claim codes and the prepared account id; the hash vector is the same in auth's {@code ClaimCodesTest}. */
class ClaimCodeTest {

    @Test
    void theHashIsTheVectorAuthChecks() {
        assertThat(ClaimCode.hex(ClaimCode.hash("7KD2MQX4PA")))
                .isEqualTo("a5ae5dbda3091e97b770fcb9b976b44976099f70a918ff5827e66105d6f74496");
    }

    @Test
    void codesAreTenCrockfordCharactersAndDoNotRepeat() {
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < 1000; i++) {
            String code = ClaimCode.generate();
            assertThat(code).matches("[0-9A-HJKMNP-TV-Z]{10}");
            seen.add(code);
        }
        assertThat(seen).hasSize(1000);
        assertThat(ClaimCode.formatted("7KD2MQX4PA")).isEqualTo("7KD2M-QX4PA");
    }

    @Test
    void thePreparedAccountIdIsTheOneOfLane13a() {
        UUID student = UUID.fromString("b0000000-0000-4000-8000-000000000001");
        assertThat(StudentClaimService.preparedAccountId(student))
                .isEqualTo(UUID.nameUUIDFromBytes(("rozklad:student-account:" + student).getBytes()))
                .isEqualTo(StudentClaimService.preparedAccountId(student));
    }
}
