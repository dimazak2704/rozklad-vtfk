package ua.vtc.rozklad.core.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;

import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.IdentityProviderException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/** The caller is asked for once, and only a sure «enabled admin» lets the change through. */
class ActingAdminTest {

    private static final UUID CALLER = UUID.fromString("a0000000-0000-4000-8000-000000000001");

    private final IdentityProvider auth = mock(IdentityProvider.class);
    private final ActingAdmin actingAdmin = new ActingAdmin(auth);

    @Test
    void anAdminCostsOneCall() {
        FakeIdentityProvider accounts = new FakeIdentityProvider();
        UUID admin = accounts.usableAdmin("zavuch");
        given(auth.findUser(admin)).willReturn(accounts.findUser(admin));

        actingAdmin.require(new CurrentUser(admin, "zavuch", Set.of("ADMIN")));

        verify(auth).findUser(admin);
        verifyNoMoreInteractions(auth);
    }

    @Test
    void withoutAnAnswerOfAuthNothingIsChanged() {
        given(auth.findUser(CALLER)).willThrow(new IdentityProviderException("connection refused", null));

        assertThatThrownBy(() -> actingAdmin.require(new CurrentUser(CALLER, "zavuch", Set.of("ADMIN"))))
                .isInstanceOfSatisfying(ErrorResponseException.class,
                        error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
    }

    @Test
    void aTokenWithoutAnAccountIdIsRefused() {
        assertThatThrownBy(() -> actingAdmin.require(new CurrentUser(null, "zavuch", Set.of("ADMIN"))))
                .isInstanceOfSatisfying(ErrorResponseException.class,
                        error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN));
        verifyNoInteractions(auth);
    }
}
