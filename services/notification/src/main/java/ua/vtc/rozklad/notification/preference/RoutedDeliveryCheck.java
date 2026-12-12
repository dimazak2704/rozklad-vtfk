package ua.vtc.rozklad.notification.preference;

import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import ua.vtc.rozklad.notification.binding.BindingType;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.binding.ChatBindings;
import ua.vtc.rozklad.notification.core.CoreClient;
import ua.vtc.rozklad.notification.core.CoreClient.LinkedStudent;
import ua.vtc.rozklad.notification.core.CoreClient.MailRecipientQuery;
import ua.vtc.rozklad.notification.core.CoreDtos.MailRecipient;
import ua.vtc.rozklad.notification.core.RedisJsonCache;
import ua.vtc.rozklad.notification.delivery.OutboundMessage;
import ua.vtc.rozklad.notification.delivery.OutboundRelevance;

/**
 * The last check of a routed message right before it goes out (diploma ROADMAP §5.6): the binding still exists,
 * the addressed account still exists and is enabled, and {@link TelegramTargetPolicy} still lets the kind into that
 * chat for that account (the teacher of a TEACHER chat is the account's teacher). A message that fails is not sent;
 * the worker records the reason, never the text. Core unreachable: the check throws and the worker retries later.
 *
 * <p>A student's chat is checked against core once more ({@code GET /api/internal/notify/students/by-account}): the
 * account is still linked to the chat's student, the student is enrolled in a group today and core has not switched
 * the account off. When the student moved to another group the chat follows it from now on.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class RoutedDeliveryCheck implements OutboundRelevance {

    static final String UNKNOWN_KIND = "Невідомий вид сповіщення.";
    static final String BINDING_GONE = "Прив’язку чату видалено.";
    static final String ACCOUNT_GONE = "Обліковий запис адресата не знайдено або вимкнено.";
    public static final String STUDENT_GONE = "Обліковий запис більше не пов’язаний зі студентом цього чату.";
    static final String NOT_ENROLLED = "Студент зараз не навчається в жодній групі.";

    /** Short: a disabled account must stop getting messages soon, while a burst of messages asks core once. */
    private static final Duration ACCOUNT_TTL = Duration.ofMinutes(1);
    private static final TypeReference<List<MailRecipient>> LIST = new TypeReference<>() {
    };
    private static final TypeReference<List<LinkedStudent>> STUDENTS = new TypeReference<>() {
    };

    private final ChatBindings bindings;
    private final CoreClient core;
    private final RedisJsonCache cache;

    public RoutedDeliveryCheck(ChatBindings bindings, CoreClient core, RedisJsonCache cache) {
        this.bindings = bindings;
        this.core = core;
        this.cache = cache;
    }

    @Override
    public Optional<String> obsoleteReason(OutboundMessage message) {
        if (message.getNotificationKind() == null) {
            return Optional.empty();
        }
        Optional<NotificationKind> kind = NotificationKind.parse(message.getNotificationKind());
        if (kind.isEmpty()) {
            return Optional.of(UNKNOWN_KIND);
        }
        Optional<ChatBinding> binding = message.getBindingId() == null ? Optional.empty()
                : bindings.byId(message.getBindingId()).filter(found -> found.getChatId() == message.getChatId());
        if (binding.isEmpty()) {
            return Optional.of(BINDING_GONE);
        }
        Optional<MailRecipient> account = account(message.getAccountId());
        if (account.isEmpty()) {
            return Optional.of(ACCOUNT_GONE);
        }
        UUID studentId = null;
        if (binding.get().getType() == BindingType.STUDENT) {
            Optional<LinkedStudent> student = student(message.getAccountId());
            if (student.isEmpty() || !binding.get().getStudentId().equals(student.get().studentId())) {
                return Optional.of(STUDENT_GONE);
            }
            if (!student.get().accountActive()) {
                return Optional.of(ACCOUNT_GONE);
            }
            if (!student.get().reachable()) {
                return Optional.of(NOT_ENROLLED);
            }
            bindings.followStudentGroup(binding.get().getId(), student.get().groupId(), student.get().groupCode());
            studentId = student.get().studentId();
        }
        Addressee addressee = new Addressee(message.getAccountId(), account.get().teacherId(), studentId);
        return TelegramTargetPolicy.refusal(kind.get(), binding.get(), addressee);
    }

    /**
     * Why a student's chat may no longer show that student's data (the bot menu's answers, which are not routed
     * messages): core links the binding's account to another student or none ({@link #STUDENT_GONE}), or has
     * switched the account off ({@link #ACCOUNT_GONE}). Empty when the chat is still the student's. Core unreachable:
     * throws, like {@link #obsoleteReason}.
     */
    public Optional<String> studentChatRefusal(ChatBinding binding) {
        if (binding.getType() != BindingType.STUDENT || binding.getAccountId() == null) {
            return Optional.of(STUDENT_GONE);
        }
        Optional<LinkedStudent> student = student(binding.getAccountId());
        if (student.isEmpty() || !binding.getStudentId().equals(student.get().studentId())) {
            return Optional.of(STUDENT_GONE);
        }
        return student.get().accountActive() ? Optional.empty() : Optional.of(ACCOUNT_GONE);
    }

    /** The student core links to the account now (cached as briefly as the account itself); empty when none. */
    private Optional<LinkedStudent> student(UUID accountId) {
        List<LinkedStudent> found = cache.get("routed-student:" + accountId, STUDENTS, ACCOUNT_TTL,
                () -> core.studentByAccount(accountId).stream().toList());
        return (found == null ? List.<LinkedStudent>of() : found).stream().findFirst();
    }

    /** The account when it exists and may get messages (a demo account of the stand may: it is the owner's own). */
    private Optional<MailRecipient> account(UUID accountId) {
        MailRecipientQuery query = MailRecipientQuery.account(accountId);
        List<MailRecipient> found = cache.get("routed-account:" + accountId, LIST, ACCOUNT_TTL,
                () -> core.mailRecipients(query));
        return (found == null ? List.<MailRecipient>of() : found).stream()
                .filter(recipient -> accountId.equals(recipient.accountId()))
                .filter(recipient -> recipient.enabled() && !recipient.revoked())
                .findFirst();
    }
}
