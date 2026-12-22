package ua.vtc.rozklad.notification.binding;

import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.core.CoreClient;
import ua.vtc.rozklad.notification.core.CoreClient.MailRecipientQuery;
import ua.vtc.rozklad.notification.core.CoreDtos.MailRecipient;

/**
 * Whether the account behind a binding code still has access. A token lives up to 15 minutes after the access is
 * taken away and a code up to a day, while a bound chat stays bound, so the account is read from the sign-in service
 * (through core, never from a cache) both when a code is issued and when it is redeemed.
 */
@Component
public class CodeCreators {

    private static final String ADMIN = "ADMIN";

    private final CoreClient core;

    public CodeCreators(CoreClient core) {
        this.core = core;
    }

    /** The account works (a demo account too) and, when {@code asAdmin}, is still an administrator. */
    boolean hasAccess(UUID accountId, boolean asAdmin) {
        return working(accountId).filter(account -> !asAdmin || account.hasRole(ADMIN)).isPresent();
    }

    /**
     * May the code still be redeemed? A service chat, a group chat and somebody else's teacher chat need a creator
     * who is still an administrator; his own teacher chat and a subscription need only a working account.
     * Calls core: not for use inside a transaction.
     */
    public boolean creatorHasAccess(BindingCode code) {
        return code.creatorAccountId().flatMap(this::working)
                .filter(creator -> creator.hasRole(ADMIN) || switch (code.getType()) {
                    case ADMIN_CHAT, GROUP_CHAT -> false;
                    case TEACHER -> code.target().teacherId().equals(creator.teacherId());
                    case SUBSCRIBER -> true;
                })
                .isPresent();
    }

    private Optional<MailRecipient> working(UUID accountId) {
        return core.mailRecipients(MailRecipientQuery.account(accountId)).stream()
                .filter(account -> accountId.equals(account.accountId()) && account.enabled() && !account.revoked())
                .findFirst();
    }
}
