package ua.vtc.rozklad.notification.email;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Stream;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import ua.vtc.rozklad.notification.config.MailChannelProperties;
import ua.vtc.rozklad.notification.core.CoreClient;
import ua.vtc.rozklad.notification.core.CoreClient.MailRecipientQuery;
import ua.vtc.rozklad.notification.core.CoreDtos.MailRecipient;
import ua.vtc.rozklad.notification.core.RedisJsonCache;

/**
 * The people behind an intent, from core's {@code GET /api/internal/mail-recipients}: core holds the accounts
 * (it reads them from the sign-in service), notification only caches the answers for
 * {@code app.mail.recipients-cache-ttl}. Addresses never travel in events. core unreachable →
 * {@code UpstreamUnavailableException}, and the intent is retried.
 */
@Component
public class EmailRecipients {

    static final String ADMIN = "ADMIN";
    static final String DISPATCHER = "DISPATCHER";
    private static final TypeReference<List<MailRecipient>> LIST = new TypeReference<>() {
    };

    private final CoreClient core;
    private final RedisJsonCache cache;
    private final MailChannelProperties properties;

    public EmailRecipients(CoreClient core, RedisJsonCache cache, MailChannelProperties properties) {
        this.core = core;
        this.cache = cache;
        this.properties = properties;
    }

    /** Active people an intent addresses (not yet filtered by address or settings). */
    public List<MailRecipient> of(EmailNotice notice) {
        List<MailRecipient> found = switch (notice.getTarget()) {
            case TEACHER -> cached(MailRecipientQuery.teacher(notice.getTeacherId()));
            // хто сам зробив дію (власна відсутність диспетчера), листа про неї не отримує
            case ADMINS -> office().stream()
                    .filter(recipient -> notice.getExceptAccountId() == null
                            || !notice.getExceptAccountId().equals(recipient.accountId()))
                    .toList();
            case ACCOUNT -> cached(MailRecipientQuery.account(notice.getAccountId()));
        };
        return found.stream().filter(MailRecipient::active).toList();
    }

    /**
     * The dispatcher's office: accounts with the role ADMIN or DISPATCHER, each once (an account may hold both),
     * in core's order (admins first).
     */
    private List<MailRecipient> office() {
        Map<UUID, MailRecipient> byAccount = new LinkedHashMap<>();
        Stream.concat(cached(MailRecipientQuery.role(ADMIN)).stream(),
                        cached(MailRecipientQuery.role(DISPATCHER)).stream())
                .filter(recipient -> recipient.hasRole(ADMIN) || recipient.hasRole(DISPATCHER))
                .filter(recipient -> recipient.accountId() != null)
                .forEach(recipient -> byAccount.putIfAbsent(recipient.accountId(), recipient));
        return List.copyOf(byAccount.values());
    }

    /** The active accounts linked to a teacher (cached like an intent's people). */
    public List<MailRecipient> teacher(UUID teacherId) {
        return cached(MailRecipientQuery.teacher(teacherId)).stream().filter(MailRecipient::active).toList();
    }

    /** The caller's own account, read fresh (the settings page). */
    public Optional<MailRecipient> account(UUID accountId) {
        return core.mailRecipients(MailRecipientQuery.account(accountId)).stream()
                .filter(recipient -> accountId.equals(recipient.accountId()))
                .findFirst();
    }

    private List<MailRecipient> cached(MailRecipientQuery query) {
        List<MailRecipient> recipients = cache.get("mail-recipients:" + query.key(), LIST,
                properties.recipientsCacheTtl(), () -> core.mailRecipients(query));
        return recipients == null ? List.of() : recipients;
    }
}
