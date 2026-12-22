package ua.vtc.rozklad.core.identity.internal;

import java.util.Locale;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.Account;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.AccountNotFoundException;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.EmailTakenException;
import ua.vtc.rozklad.core.identity.internal.IdentityProvider.IdentityProviderException;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

/**
 * The e-mail of an account as an admin sets it («Доступи», an invite with an address). The address is where the
 * letters go (notification counts it as verified on a trusted domain such as {@code vtc.vn.ua}, or once the
 * account signs in with Google) and the address the first Google sign-in binds. So only an admin sets it, never
 * the person himself, and an address Google already vouches for is not replaced.
 */
@Component
public class AccountEmails {

    static final String EMAIL_TAKEN = "Ця адреса вже має доступ.";
    static final String EMAIL_FROM_GOOGLE = "Адресу цього облікового запису підтвердив Google. Щоб змінити її, "
            + "спершу відв'яжіть Google.";

    private static final Logger log = LoggerFactory.getLogger(AccountEmails.class);

    private final IdentityProvider identityProvider;

    public AccountEmails(IdentityProvider identityProvider) {
        this.identityProvider = identityProvider;
    }

    /** {@code null} stays {@code null}; otherwise the trimmed address in lower case, never blank (400 {@code email}). */
    static String normalize(String email) {
        if (email == null) {
            return null;
        }
        String trimmed = email.strip();
        if (trimmed.isEmpty()) {
            throw FieldValidationException.of("email", "Вкажіть e-mail.");
        }
        return trimmed.toLowerCase(Locale.ROOT);
    }

    /**
     * Gives {@code account} the address {@code email} (already normalized); the same address changes nothing.
     *
     * @return whether the address changed
     * @throws org.springframework.web.ErrorResponseException 409 {@code EMAIL_TAKEN} (another account has it),
     *                                                        409 {@code EMAIL_FROM_GOOGLE} (the account signs in
     *                                                        with Google under another address), 503 auth down
     */
    boolean set(Account account, String email) {
        if (change(account, email) == null) {
            return false;
        }
        try {
            identityProvider.setEmail(account.id(), email);
        } catch (EmailTakenException taken) {
            throw IdentityProblems.accessConflict("EMAIL_TAKEN", EMAIL_TAKEN);
        } catch (AccountNotFoundException missing) {
            throw IdentityProblems.identityChangeUnavailable(missing);
        } catch (IdentityProviderException unanswered) {
            // auth міг зберегти адресу, а відповідь загубилася: повтор побачив би «та сама адреса» і не закрив посилань
            if (identityProvider.findUserIfReachable(account.id())
                    .filter(saved -> email.equalsIgnoreCase(saved.email())).isEmpty()) {
                throw IdentityProblems.identityChangeUnavailable(unanswered);
            }
        }
        log.info("E-mail of account {} set", account.id());
        return true;
    }

    /**
     * The address {@code account} should get, checked by the same rules as {@link #set} but not sent anywhere, for a
     * caller that changes it together with other fields ({@link IdentityProvider#updateAccount}).
     *
     * @return {@code email}, or {@code null} when nothing changes (no address given or the same one)
     * @throws org.springframework.web.ErrorResponseException 409 {@code EMAIL_FROM_GOOGLE}
     */
    String change(Account account, String email) {
        if (email == null || email.equalsIgnoreCase(account.email())) {
            return null;
        }
        if (account.googleLinked() && account.email() != null) {
            throw IdentityProblems.accessConflict("EMAIL_FROM_GOOGLE", EMAIL_FROM_GOOGLE);
        }
        return email;
    }

    /** 409 {@code EMAIL_TAKEN}: another account has the address. */
    static RuntimeException taken() {
        return IdentityProblems.accessConflict("EMAIL_TAKEN", EMAIL_TAKEN);
    }
}
