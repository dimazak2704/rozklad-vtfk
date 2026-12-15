package ua.vtc.rozklad.core.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** Usernames derived from an e-mail always satisfy the username rule of {@code auth}. */
class EmailUsernamesTest {

    private static final String AUTH_USERNAME = "^[a-z][a-z0-9._-]{2,49}$";

    @ParameterizedTest
    @CsvSource({
            "mykhailo.krentsin+dispatcher@vtc.vn.ua, mykhailo.krentsin.dispatcher",
            "Krentsin@College.example,               krentsin",
            "o'brien_k-1@vtc.vn.ua,                  obrien_k-1",
            "2026.teacher@vtc.vn.ua,                 user2026.teacher",
            ".hidden@vtc.vn.ua,                      user.hidden",
            "ab@vtc.vn.ua,                           user.ab",
            "дмитро@vtc.vn.ua,                       user",
            "+@vtc.vn.ua,                            user.",
    })
    void baseFollowsTheRule(String email, String expected) {
        assertThat(EmailUsernames.base(email)).isEqualTo(expected).matches(AUTH_USERNAME);
    }

    @Test
    void longAddressesAreCutTo50EvenWithASuffix() {
        String base = EmailUsernames.base("a".repeat(70) + "@vtc.vn.ua");

        assertThat(base).hasSize(50).matches(AUTH_USERNAME);
        assertThat(EmailUsernames.candidate(base, 1)).isEqualTo(base);
        assertThat(EmailUsernames.candidate(base, 2)).hasSize(50).endsWith("-2").matches(AUTH_USERNAME);
        assertThat(EmailUsernames.candidate(base, 100)).hasSize(50).endsWith("-100").matches(AUTH_USERNAME);
        assertThat(EmailUsernames.candidate("krentsin", 3)).isEqualTo("krentsin-3");
    }
}
