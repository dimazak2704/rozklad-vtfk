package ua.vtc.rozklad.notification.email;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.notification.core.CoreClient;
import ua.vtc.rozklad.notification.core.CoreClient.MailRecipientQuery;
import ua.vtc.rozklad.notification.core.CoreDtos.MailRecipient;
import ua.vtc.rozklad.notification.core.RedisJsonCache;
import ua.vtc.rozklad.notification.support.MailTestProperties;

/** Who «every dispatcher» is: the accounts with the role ADMIN or DISPATCHER, each once, active ones only. */
class EmailRecipientsTest {

    private static final UUID ADMIN = UUID.fromString("00000000-0000-4000-8000-000000000001");
    private static final UUID DISPATCHER = UUID.fromString("00000000-0000-4000-8000-000000000002");
    private static final UUID BOTH = UUID.fromString("00000000-0000-4000-8000-000000000003");
    private static final UUID REVOKED = UUID.fromString("00000000-0000-4000-8000-000000000004");
    private static final UUID ACTOR = UUID.fromString("00000000-0000-4000-8000-000000000005");

    private final CoreClient core = mock(CoreClient.class);
    private final RedisJsonCache cache = mock(RedisJsonCache.class);
    private final EmailRecipients recipients = new EmailRecipients(core, cache, MailTestProperties.of());

    @BeforeEach
    @SuppressWarnings("unchecked")
    void cacheReadsThrough() {
        when(cache.get(anyString(), any(), any(), any()))
                .thenAnswer(call -> ((Supplier<Object>) call.getArgument(3)).get());
    }

    @Test
    void theOfficeIsAdminsAndDispatchersEachOnceWithoutTheActorAndTheInactive() {
        when(core.mailRecipients(MailRecipientQuery.role("ADMIN"))).thenReturn(List.of(
                person(ADMIN, true, "ADMIN"), person(BOTH, true, "ADMIN", "DISPATCHER"),
                person(ACTOR, true, "ADMIN", "TEACHER")));
        when(core.mailRecipients(MailRecipientQuery.role("DISPATCHER"))).thenReturn(List.of(
                person(BOTH, true, "ADMIN", "DISPATCHER"), person(DISPATCHER, true, "DISPATCHER"),
                person(REVOKED, false, "DISPATCHER")));

        List<MailRecipient> found = recipients.of(toOffice().except(ACTOR));

        assertThat(found).extracting(MailRecipient::accountId).containsExactly(ADMIN, BOTH, DISPATCHER);
    }

    /** An answer of core that lists an account without the asked role (a stale cache) is not trusted. */
    @Test
    void anAccountWithoutAnOfficeRoleIsNotAddressed() {
        when(core.mailRecipients(MailRecipientQuery.role("ADMIN"))).thenReturn(List.of(person(ADMIN, true, "TEACHER")));
        when(core.mailRecipients(MailRecipientQuery.role("DISPATCHER"))).thenReturn(List.of());

        assertThat(recipients.of(toOffice())).isEmpty();
    }

    @Test
    void anOfficeOfDispatchersOnlyIsStillReached() {
        when(core.mailRecipients(MailRecipientQuery.role("ADMIN"))).thenReturn(List.of());
        when(core.mailRecipients(MailRecipientQuery.role("DISPATCHER"))).thenReturn(List.of(
                person(DISPATCHER, true, "DISPATCHER")));

        assertThat(recipients.of(toOffice())).extracting(MailRecipient::accountId).containsExactly(DISPATCHER);
    }

    /** The address was just corrected in «Доступи»: a letter to one person never goes by the cached answer. */
    @Test
    void oneTeacherOrAccountIsReadPastTheCache() {
        UUID teacher = UUID.randomUUID();
        doReturn(List.of()).when(cache).get(anyString(), any(), any(), any());
        when(core.mailRecipients(MailRecipientQuery.teacher(teacher))).thenReturn(List.of(
                person(ACTOR, true, "TEACHER"), person(REVOKED, false, "TEACHER")));
        when(core.mailRecipients(MailRecipientQuery.account(ADMIN))).thenReturn(List.of(person(ADMIN, true, "ADMIN")));

        assertThat(recipients.teacher(teacher)).extracting(MailRecipient::accountId).containsExactly(ACTOR);
        assertThat(recipients.of(intent(EmailKind.SUBSTITUTION_NOTICE, EmailNoticeTarget.TEACHER, teacher, null)))
                .extracting(MailRecipient::accountId).containsExactly(ACTOR);
        assertThat(recipients.of(intent(EmailKind.TEST, EmailNoticeTarget.ACCOUNT, null, ADMIN)))
                .extracting(MailRecipient::accountId).containsExactly(ADMIN);
        assertThat(recipients.of(toOffice())).as("the office lists stay cached").isEmpty();
    }

    private static EmailNotice intent(EmailKind kind, EmailNoticeTarget target, UUID teacher, UUID account) {
        return new EmailNotice(kind, target, teacher, account, null, null, null, "{}", UUID.randomUUID(),
                "test:" + UUID.randomUUID(), Instant.parse("2026-10-19T07:00:00Z"));
    }

    private static EmailNotice toOffice() {
        return new EmailNotice(EmailKind.SUBSTITUTION_DECLINED, EmailNoticeTarget.ADMINS, null, null, null, null,
                null, "{}", UUID.randomUUID(), "test:" + UUID.randomUUID(), Instant.parse("2026-10-19T07:00:00Z"));
    }

    private static MailRecipient person(UUID account, boolean enabled, String... roles) {
        return new MailRecipient(account, null, "Особа", null, account + "@vtc.vn.ua", false, List.of(roles), enabled,
                false, false);
    }
}
