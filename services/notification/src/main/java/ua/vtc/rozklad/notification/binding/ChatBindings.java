package ua.vtc.rozklad.notification.binding;

import java.time.Clock;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.notification.bot.BotUpdate.ChatRef;
import ua.vtc.rozklad.notification.config.TelegramProperties;
import ua.vtc.rozklad.notification.core.CoreDtos.PublicGroup;
import ua.vtc.rozklad.notification.shared.ChatIds;
import ua.vtc.rozklad.notification.web.BusinessRuleException;
import ua.vtc.rozklad.notification.web.NotFoundException;

/** Chat bindings: who receives what. The single source for "may the bot write to this chat". */
@Service
public class ChatBindings {

    static final String OWNER_CHAT_TITLE = "Чат власника бота";

    private static final Logger log = LoggerFactory.getLogger(ChatBindings.class);

    private final ChatBindingRepository repository;
    private final TelegramProperties telegram;
    private final Clock clock;

    public ChatBindings(ChatBindingRepository repository, TelegramProperties telegram, Clock clock) {
        this.repository = repository;
        this.telegram = telegram;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public List<ChatBinding> list() {
        return repository.findAllForListing();
    }

    @Transactional
    public void delete(UUID id) {
        ChatBinding binding = repository.findById(id)
                .orElseThrow(() -> new NotFoundException("Прив’язку не знайдено."));
        repository.delete(binding);
        log.info("Binding {} {} of chat {} deleted", binding.getType(), id, ChatIds.mask(binding.getChatId()));
    }

    /** Owner chat (TELEGRAM_OWNER_CHAT_ID) as ADMIN_CHAT — dev convenience, idempotent. */
    @Transactional
    public void ensureOwnerAdminChat(long ownerChatId) {
        if (repository.findByChatIdAndType(ownerChatId, BindingType.ADMIN_CHAT).isEmpty()) {
            repository.save(ChatBinding.adminChat(ownerChatId, OWNER_CHAT_TITLE, now()));
            log.info("Owner chat {} registered as ADMIN_CHAT", ChatIds.mask(ownerChatId));
        }
    }

    /** The bot may write to the owner chat and to chats bound through the system. */
    @Transactional(readOnly = true)
    public boolean isKnownChat(long chatId) {
        return telegram.isOwnerChat(chatId) || repository.existsByChatId(chatId);
    }

    /**
     * A chat of college staff: the owner chat, a teacher's own chat or an admin chat. Such chats see the whole
     * substitution history in the bot, like signed-in staff on the site; other chats see core's public window.
     */
    @Transactional(readOnly = true)
    public boolean isStaffChat(long chatId) {
        return telegram.isOwnerChat(chatId)
                || repository.existsByChatIdAndTypeIn(chatId, List.of(BindingType.TEACHER, BindingType.ADMIN_CHAT));
    }

    @Transactional(readOnly = true)
    public Optional<ChatBinding> find(long chatId, BindingType type) {
        return repository.findByChatIdAndType(chatId, type);
    }

    /**
     * The group a private chat follows: the student's own group for a student chat, otherwise the group the chat
     * subscribed to («Моя група»).
     */
    @Transactional(readOnly = true)
    public Optional<ChatBinding> subscription(long chatId) {
        return find(chatId, BindingType.STUDENT).or(() -> find(chatId, BindingType.SUBSCRIBER));
    }

    @Transactional(readOnly = true)
    public Optional<ChatBinding> studentBinding(long chatId) {
        return find(chatId, BindingType.STUDENT);
    }

    @Transactional(readOnly = true)
    public Optional<ChatBinding> studentChat(UUID studentId) {
        return repository.findByTypeAndStudentId(BindingType.STUDENT, studentId);
    }

    /** The student chat of a sign-in account (at most one: one account is one student). */
    @Transactional(readOnly = true)
    public Optional<ChatBinding> studentChatOfAccount(UUID accountId) {
        return repository.findByTypeAndAccountId(BindingType.STUDENT, accountId).stream().findFirst();
    }

    @Transactional(readOnly = true)
    public Optional<ChatBinding> teacherBinding(long chatId) {
        return find(chatId, BindingType.TEACHER);
    }

    @Transactional(readOnly = true)
    public Optional<ChatBinding> groupChat(long chatId) {
        return find(chatId, BindingType.GROUP_CHAT);
    }

    @Transactional(readOnly = true)
    public Optional<ChatBinding> teacherChat(UUID teacherId) {
        return repository.findByTypeAndTeacherId(BindingType.TEACHER, teacherId);
    }

    @Transactional(readOnly = true)
    public List<ChatBinding> groupChatsFor(Collection<UUID> groupIds) {
        return groupIds.isEmpty() ? List.of() : repository.findByTypeAndGroupIdIn(BindingType.GROUP_CHAT, groupIds);
    }

    @Transactional(readOnly = true)
    public List<ChatBinding> teacherChatsFor(Collection<UUID> teacherIds) {
        return teacherIds.isEmpty() ? List.of()
                : repository.findByTypeAndTeacherIdIn(BindingType.TEACHER, teacherIds);
    }

    @Transactional(readOnly = true)
    public List<ChatBinding> adminChats() {
        return repository.findByType(BindingType.ADMIN_CHAT);
    }

    /**
     * Subscribers, student chats and group chats with the morning schedule on (one query). A student chat never
     * keeps a subscription next to it ({@link #bind}), so a chat gets one schedule.
     */
    @Transactional(readOnly = true)
    public List<ChatBinding> digestSubscribers() {
        return repository.findByTypeInAndDigestEnabledTrue(
                List.of(BindingType.SUBSCRIBER, BindingType.GROUP_CHAT, BindingType.STUDENT));
    }

    /**
     * «Моя група» in a private chat: subscribe or switch the group (digest stays as chosen).
     *
     * @throws IllegalStateException in a student chat: its group comes from the college's records
     */
    @Transactional
    public ChatBinding subscribe(long chatId, PublicGroup group) {
        if (repository.findByChatIdAndType(chatId, BindingType.STUDENT).isPresent()) {
            throw new IllegalStateException("a student chat follows the student's own group");
        }
        Optional<ChatBinding> existing = repository.findByChatIdAndType(chatId, BindingType.SUBSCRIBER);
        if (existing.isPresent()) {
            ChatBinding binding = existing.get();
            binding.retarget(group.id(), group.code(), ChatBinding.subscriberTitle(group.code()), now());
            return binding;
        }
        return repository.save(ChatBinding.subscriber(chatId, group.id(), group.code(), now()));
    }

    /** @return false when the chat follows no group (neither a subscription nor a student chat) */
    @Transactional
    public boolean setDigest(long chatId, boolean enabled) {
        Optional<ChatBinding> subscription = repository.findByChatIdAndType(chatId, BindingType.STUDENT)
                .or(() -> repository.findByChatIdAndType(chatId, BindingType.SUBSCRIBER));
        subscription.ifPresent(binding -> binding.setDigestEnabled(enabled, now()));
        return subscription.isPresent();
    }

    /**
     * {@code /rozklad_on}, {@code /rozklad_off} in a group chat (the caller checked that the author is a chat admin).
     *
     * @return the group chat binding, empty when the chat is not bound to a group
     */
    @Transactional
    public Optional<ChatBinding> setGroupChatDigest(long chatId, boolean enabled) {
        Optional<ChatBinding> groupChat = repository.findByChatIdAndType(chatId, BindingType.GROUP_CHAT);
        groupChat.ifPresent(binding -> {
            if (binding.isDigestEnabled() != enabled) {
                binding.setDigestEnabled(enabled, now());
                log.info("Morning schedule of group chat {} switched {}", ChatIds.mask(chatId), enabled ? "on" : "off");
            }
        });
        return groupChat;
    }

    /**
     * The admin's switch in the web panel ({@code PATCH /api/notify/bindings/{id}}).
     *
     * @throws NotFoundException unknown binding
     * @throws BusinessRuleException {@code digest-not-supported} for teacher and admin chats
     */
    @Transactional
    public ChatBinding setDigest(UUID id, boolean enabled) {
        ChatBinding binding = repository.findById(id)
                .orElseThrow(() -> new NotFoundException("Прив’язку не знайдено."));
        if (!binding.getType().canGetDigest()) {
            throw new BusinessRuleException("digest-not-supported",
                    "Ранковий розклад надсилається лише в чати груп, студентам і підписникам.");
        }
        if (binding.isDigestEnabled() != enabled) {
            binding.setDigestEnabled(enabled, now());
            log.info("Morning schedule of {} {} switched {} in the web panel", binding.getType(), id,
                    enabled ? "on" : "off");
        }
        return binding;
    }

    /**
     * Applies a redeemed code to a chat (replaces an existing binding of the same type). A student chat replaces
     * the student's previous chat and the chat's own subscription, whose morning-schedule choice it keeps.
     */
    @Transactional
    public ChatBinding bind(BindingTarget target, ChatRef chat) {
        Instant now = now();
        if (target.type() == BindingType.TEACHER) {
            // викладач отримує запити лише в одному чаті: прив'язка нового чату прибирає старий
            repository.deleteTeacherBindingsElsewhere(BindingType.TEACHER, target.teacherId(), chat.id());
        }
        if (target.type() == BindingType.STUDENT) {
            return bindStudent(target, chat, now);
        }
        Optional<ChatBinding> existing = repository.findByChatIdAndType(chat.id(), target.type());
        ChatBinding binding = switch (target.type()) {
            case GROUP_CHAT -> existing.map(found -> {
                found.retarget(target.groupId(), target.groupCode(), groupChatTitle(chat, target), now);
                return found;
            }).orElseGet(() -> ChatBinding.groupChat(chat.id(), target.groupId(), target.groupCode(),
                    groupChatTitle(chat, target), now));
            case SUBSCRIBER -> existing.map(found -> {
                found.retarget(target.groupId(), target.groupCode(),
                        ChatBinding.subscriberTitle(target.groupCode()), now);
                return found;
            }).orElseGet(() -> ChatBinding.subscriber(chat.id(), target.groupId(), target.groupCode(), now));
            case TEACHER -> {
                ChatBinding teacher = existing.map(found -> {
                    found.reassignTeacher(target.teacherId(), target.label(), now);
                    return found;
                }).orElseGet(() -> ChatBinding.teacher(chat.id(), target.teacherId(), target.label(), now));
                teacher.linkedBy(telegramAccount(chat), now);
                yield teacher;
            }
            case ADMIN_CHAT -> existing.map(found -> {
                found.rename(adminChatTitle(chat), now);
                return found;
            }).orElseGet(() -> ChatBinding.adminChat(chat.id(), adminChatTitle(chat), now));
            case STUDENT -> throw new IllegalStateException("student chats are bound by bindStudent");
        };
        ChatBinding saved = repository.save(binding);
        log.info("Chat {} bound as {} ({})", ChatIds.mask(chat.id()), target.type(), target.label());
        return saved;
    }

    private ChatBinding bindStudent(BindingTarget target, ChatRef chat, Instant now) {
        // студент отримує персональні сповіщення лише в одному чаті: новий чат прибирає старий
        repository.deleteStudentBindingsElsewhere(BindingType.STUDENT, target.studentId(), chat.id());
        Optional<ChatBinding> subscriber = repository.findByChatIdAndType(chat.id(), BindingType.SUBSCRIBER);
        boolean digest = subscriber.map(ChatBinding::isDigestEnabled).orElse(true);
        if (subscriber.isPresent()) {
            // підписник стає студентом: розклад тепер власної групи, вибір ранкової розсилки зберігаємо
            repository.deleteByChatIdAndType(chat.id(), BindingType.SUBSCRIBER);
        }
        ChatBinding binding = repository.findByChatIdAndType(chat.id(), BindingType.STUDENT)
                .map(found -> {
                    found.reassignStudent(target.studentId(), target.accountId(), target.groupId(),
                            target.groupCode(), now);
                    return found;
                })
                .orElseGet(() -> ChatBinding.student(chat.id(), target.studentId(), target.accountId(),
                        target.groupId(), target.groupCode(), digest, now));
        binding.linkedBy(telegramAccount(chat), now);
        ChatBinding saved = repository.save(binding);
        log.info("Chat {} bound as STUDENT{}", ChatIds.mask(chat.id()), subscriber.isPresent()
                ? " (was a subscriber)" : "");
        return saved;
    }

    /**
     * The send-time check found the student in another group: the chat follows the new group from now on.
     *
     * @return whether anything changed
     */
    @Transactional
    public boolean followStudentGroup(UUID bindingId, UUID groupId, String groupCode) {
        return repository.findById(bindingId)
                .filter(binding -> binding.getType() == BindingType.STUDENT)
                .filter(binding -> groupId != null && groupCode != null && !groupId.equals(binding.getGroupId()))
                .map(binding -> {
                    binding.retarget(groupId, groupCode, ChatBinding.studentTitle(groupCode), now());
                    log.info("Student chat {} now follows another group", ChatIds.mask(binding.getChatId()));
                    return true;
                })
                .orElse(false);
    }

    /**
     * {@code DELETE /api/notify/bindings/me} by a student, or {@code /stop} in the student's chat.
     *
     * @return the chat that was unlinked, empty when the student had none
     */
    @Transactional
    public Optional<ChatBinding> unlinkStudent(UUID studentId) {
        Optional<ChatBinding> binding = repository.findByTypeAndStudentId(BindingType.STUDENT, studentId);
        binding.ifPresent(found -> {
            repository.delete(found);
            log.info("Student chat {} unlinked", ChatIds.mask(found.getChatId()));
        });
        return binding;
    }

    /**
     * {@code /stop} in a private chat: the chat stops getting the student's notifications and the group schedule
     * (the student and subscriber bindings go; a teacher's chat is unlinked only in the cabinet).
     *
     * @return number of removed bindings
     */
    @Transactional
    public int stopPrivateChat(long chatId) {
        int removed = repository.deleteByChatIdAndType(chatId, BindingType.STUDENT)
                + repository.deleteByChatIdAndType(chatId, BindingType.SUBSCRIBER);
        if (removed > 0) {
            log.info("Private chat {} stopped: {} binding(s) removed", ChatIds.mask(chatId), removed);
        }
        return removed;
    }

    /**
     * {@code DELETE /api/notify/bindings/me}: the teacher unlinks his own Telegram (for example a chat he does
     * not recognise in the cabinet).
     *
     * @return the chat that was unlinked, empty when the teacher had none
     */
    @Transactional
    public Optional<ChatBinding> unlinkTeacher(UUID teacherId) {
        Optional<ChatBinding> binding = repository.findByTypeAndTeacherId(BindingType.TEACHER, teacherId);
        binding.ifPresent(found -> {
            repository.delete(found);
            log.info("Teacher {} unlinked his Telegram chat {}", teacherId, ChatIds.mask(found.getChatId()));
        });
        return binding;
    }

    /** The binding with this id, if it still exists (the last check of a routed message). */
    @Transactional(readOnly = true)
    public Optional<ChatBinding> byId(UUID bindingId) {
        return repository.findById(bindingId);
    }

    /**
     * Is the binding a queued message was addressed to still there, for that chat? A message for a deleted
     * binding is not sent even when the chat keeps another binding (a subscription, say).
     */
    @Transactional(readOnly = true)
    public boolean isStillBound(UUID bindingId, long chatId) {
        return repository.findById(bindingId).filter(binding -> binding.getChatId() == chatId).isPresent();
    }

    /** The bot was removed from the chat or blocked: nothing can be delivered there any more. */
    @Transactional
    public int forgetChat(long chatId) {
        int removed = repository.deleteByChatId(chatId);
        if (removed > 0) {
            log.info("Bot left chat {}: {} binding(s) removed", ChatIds.mask(chatId), removed);
        }
        return removed;
    }

    /** A group became a supergroup and got a new id. */
    @Transactional
    public void migrateChat(long fromChatId, long toChatId) {
        int moved = repository.migrateChat(fromChatId, toChatId);
        if (moved > 0) {
            log.info("Chat {} migrated to {}: {} binding(s) moved", ChatIds.mask(fromChatId),
                    ChatIds.mask(toChatId), moved);
        }
    }

    private String groupChatTitle(ChatRef chat, BindingTarget target) {
        String chatTitle = chat.title() == null || chat.title().isBlank() ? "Чат групи" : chat.title();
        return chatTitle + " → " + target.groupCode();
    }

    /**
     * «Ім’я (@nick)» of the private chat that redeemed a teacher or student code, at most 100 characters;
     * {@code null} when Telegram sent neither. Only personal chats keep it: the cabinet shows the person which
     * account is linked, so a chat he does not know stands out.
     */
    static String telegramAccount(ChatRef chat) {
        String name = clean(chat.title());
        String username = clean(chat.username());
        String account = name == null ? (username == null ? null : "@" + username)
                : username == null ? name : name + " (@" + username + ")";
        return account == null || account.length() <= 100 ? account : account.substring(0, 100);
    }

    private static String clean(String value) {
        if (value == null) {
            return null;
        }
        String cleaned = value.replaceAll("\\p{Cntrl}", " ").strip();
        return cleaned.isEmpty() ? null : cleaned;
    }

    private String adminChatTitle(ChatRef chat) {
        if (telegram.isOwnerChat(chat.id())) {
            return OWNER_CHAT_TITLE;
        }
        // імена людей з особистих чатів не зберігаємо
        return chat.isPrivate() || chat.title() == null || chat.title().isBlank()
                ? "Службовий чат (особистий)"
                : chat.title();
    }

    private Instant now() {
        return clock.instant();
    }
}
