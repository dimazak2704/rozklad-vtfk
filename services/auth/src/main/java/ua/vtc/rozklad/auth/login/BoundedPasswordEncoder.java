package ua.vtc.rozklad.auth.login;

import java.time.Duration;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.springframework.security.crypto.password.PasswordEncoder;

/**
 * The password check of the sign-in form with at most {@code permits} BCrypt runs at a time. Auth runs on virtual
 * threads and has one CPU in production: without a cap a burst of parallel sign-ins (from many networks, before the
 * lockout counts any failure) would queue hundreds of BCrypt checks and stall every sign-in and token refresh. An
 * attempt that waits longer than {@code maxWait} for a permit fails with {@link PasswordCheckBusyException}.
 * Hashing new passwords ({@link #encode}) is not capped: only signed-in people and admins do it.
 */
public final class BoundedPasswordEncoder implements PasswordEncoder {

    /** How long a sign-in waits for a free check before it is refused. */
    static final Duration MAX_WAIT = Duration.ofSeconds(5);

    private final PasswordEncoder delegate;
    private final Semaphore permits;
    private final Duration maxWait;

    public BoundedPasswordEncoder(PasswordEncoder delegate, int permits, Duration maxWait) {
        this.delegate = delegate;
        this.permits = new Semaphore(permits, true);
        this.maxWait = maxWait;
    }

    @Override
    public String encode(CharSequence rawPassword) {
        return delegate.encode(rawPassword);
    }

    @Override
    public boolean matches(CharSequence rawPassword, String encodedPassword) {
        boolean acquired;
        try {
            acquired = permits.tryAcquire(maxWait.toMillis(), TimeUnit.MILLISECONDS);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new PasswordCheckBusyException();
        }
        if (!acquired) {
            throw new PasswordCheckBusyException();
        }
        try {
            return delegate.matches(rawPassword, encodedPassword);
        } finally {
            permits.release();
        }
    }

    @Override
    public boolean upgradeEncoding(String encodedPassword) {
        return delegate.upgradeEncoding(encodedPassword);
    }
}
