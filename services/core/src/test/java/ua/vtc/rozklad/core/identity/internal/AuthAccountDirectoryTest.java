package ua.vtc.rozklad.core.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.identity.AccountDirectory.AccountSummary;
import ua.vtc.rozklad.core.shared.security.Roles;

class AuthAccountDirectoryTest {

    private final FakeIdentityProvider auth = new FakeIdentityProvider();
    private final AuthAccountDirectory directory = new AuthAccountDirectory(auth);

    @Test
    void anAccountIsSummarisedByItsRoles() {
        UUID student = auth.grantedByEmail("student1@demo.rozklad.local", Set.of(Roles.STUDENT));
        UUID admin = auth.usableAdmin("admin");

        assertThat(directory.find(student)).hasValueSatisfying(summary -> {
            assertThat(summary.isStudent()).isTrue();
            assertThat(summary.isStaff()).isFalse();
            assertThat(summary.enabled()).isTrue();
        });
        assertThat(directory.find(admin)).map(AccountSummary::isStaff).contains(true);
        assertThat(directory.find(UUID.randomUUID())).isEmpty();
    }

    @Test
    void anUnreachableAuthIs503() {
        auth.goDown();

        assertThatThrownBy(() -> directory.find(UUID.randomUUID()))
                .isInstanceOfSatisfying(ErrorResponseException.class,
                        problem -> assertThat(problem.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
    }
}
