package ua.vtc.rozklad.auth.login;

import org.springframework.security.authentication.AuthenticationServiceException;

/**
 * Every permit of {@link BoundedPasswordEncoder} stayed taken for its whole wait: the attempt is refused as
 * throttled and is not a failure of the identifier.
 */
public class PasswordCheckBusyException extends AuthenticationServiceException {

    public PasswordCheckBusyException() {
        super("too many password checks at once");
    }
}
