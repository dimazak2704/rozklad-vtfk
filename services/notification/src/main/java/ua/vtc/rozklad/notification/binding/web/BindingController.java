package ua.vtc.rozklad.notification.binding.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.notification.binding.BindingCodeRequests;
import ua.vtc.rozklad.notification.binding.BindingCodeRequests.Caller;
import ua.vtc.rozklad.notification.binding.BindingCodes.IssuedCode;
import ua.vtc.rozklad.notification.binding.BindingType;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.binding.ChatBindings;
import ua.vtc.rozklad.notification.binding.MyTelegramBinding;
import ua.vtc.rozklad.notification.config.Roles;
import ua.vtc.rozklad.notification.config.TokenRoles;
import ua.vtc.rozklad.notification.config.TelegramProperties;
import ua.vtc.rozklad.notification.shared.ChatIds;
import ua.vtc.rozklad.notification.web.ConflictException;

/**
 * Chat bindings and one-time binding codes (CONTRACTS §6). With the bot switched off ({@code TELEGRAM_ENABLED})
 * the reads and the unlinks still work (old rows can be cleaned up), but a new code or a digest change answers
 * 409 {@code TELEGRAM_DISABLED}: nobody could finish the binding or receive the digest.
 */
@RestController
@RequestMapping("/api/notify/bindings")
@Tag(name = "Прив’язки чатів")
public class BindingController {

    public static final String TELEGRAM_DISABLED = "TELEGRAM_DISABLED";

    private final ChatBindings bindings;
    private final BindingCodeRequests codeRequests;
    private final MyTelegramBinding myBinding;
    private final TelegramProperties telegram;

    public BindingController(ChatBindings bindings, BindingCodeRequests codeRequests, MyTelegramBinding myBinding,
                             TelegramProperties telegram) {
        this.bindings = bindings;
        this.codeRequests = codeRequests;
        this.myBinding = myBinding;
        this.telegram = telegram;
    }

    @GetMapping
    @Operation(summary = "Прив’язані чати (id чату замасковано)")
    public List<BindingDto> list() {
        return bindings.list().stream().map(BindingDto::of).toList();
    }

    @GetMapping("/me")
    @Operation(summary = "Чи прив’язано мій Telegram (викладач або студент; 422 teacher-not-linked / "
            + "student-not-linked, коли обліковий запис ні з ким не пов’язаний)")
    public MyBindingDto mine(@AuthenticationPrincipal Jwt jwt) {
        return MyBindingDto.of(myBinding.of(self(jwt)), telegram);
    }

    @PostMapping("/me/codes")
    @Operation(summary = "Одноразовий код для мого Telegram (викладач або студент, 15 хв); чужий teacherId чи "
            + "studentId — 403; студент поза групою чи з вимкненим обліковим записом — 422 student-not-enrolled")
    public BindingCodeDto createMyCode(@RequestBody(required = false) MyCodeRequest request,
                                       @AuthenticationPrincipal Jwt jwt) {
        requireBot();
        MyCodeRequest body = request == null ? new MyCodeRequest(null, null) : request;
        return BindingCodeDto.of(myBinding.issueCode(self(jwt), body.teacherId(), body.studentId()));
    }

    @DeleteMapping("/me")
    @Operation(summary = "Відв’язати мій Telegram (викладач або студент; 204 і тоді, коли нічого не прив’язано)")
    public ResponseEntity<Void> unlinkMine(@AuthenticationPrincipal Jwt jwt) {
        myBinding.unlink(self(jwt));
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/{id}")
    @Operation(summary = "Відв’язати чат")
    public ResponseEntity<Void> delete(@PathVariable UUID id) {
        bindings.delete(id);
        return ResponseEntity.noContent().build();
    }

    @PatchMapping("/{id}")
    @Operation(summary = "Увімкнути чи вимкнути ранковий розклад о 7:30 (чат групи, підписник; 422 для інших)")
    public BindingDto update(@PathVariable UUID id, @Valid @RequestBody BindingUpdate request) {
        requireBot();
        return BindingDto.of(bindings.setDigest(id, request.digestEnabled()));
    }

    @PostMapping("/codes")
    @Operation(summary = "Одноразовий код прив’язки і deep link (чат викладача і службовий — 15 хв, інші — 24 год); "
            + "викладач — лише для себе")
    public BindingCodeDto createCode(@Valid @RequestBody BindingCodeRequest request, @AuthenticationPrincipal Jwt jwt) {
        requireBot();
        Caller caller = new Caller(username(jwt), TokenRoles.of(jwt), jwt.getTokenValue());
        return BindingCodeDto.of(codeRequests.create(request.type(), request.groupId(), request.teacherId(), caller));
    }

    private static MyTelegramBinding.Self self(Jwt jwt) {
        return new MyTelegramBinding.Self(accountId(jwt), username(jwt), TokenRoles.of(jwt).contains(Roles.STUDENT),
                jwt.getTokenValue());
    }

    /** The token subject is the account id; {@code null} when it is not one. */
    private static UUID accountId(Jwt jwt) {
        try {
            return jwt.getSubject() == null ? null : UUID.fromString(jwt.getSubject());
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private static String username(Jwt jwt) {
        String username = jwt.getClaimAsString("preferred_username");
        if (username != null) {
            return username;
        }
        return jwt.getSubject() != null ? jwt.getSubject() : "unknown";
    }

    private void requireBot() {
        if (!telegram.enabled()) {
            throw new ConflictException(TELEGRAM_DISABLED, "Telegram-бот вимкнено: сповіщення надходять листами "
                    + "й у кабінет.");
        }
    }

    /** {@code PATCH /api/notify/bindings/{id}}: the only setting an admin changes in a binding. */
    public record BindingUpdate(@NotNull(message = "Вкажіть, чи надсилати ранковий розклад.") Boolean digestEnabled) {
    }

    /** {@code POST /api/notify/bindings/me/codes}: optional, only checked against the caller. */
    public record MyCodeRequest(UUID teacherId, UUID studentId) {
    }

    public record BindingCodeRequest(@NotNull(message = "Оберіть тип прив’язки.") BindingType type, UUID groupId,
                                     UUID teacherId) {
    }

    /**
     * {@code chatId} is masked. Additive to the contract: {@code groupCode}, {@code digestEnabled} and, for a
     * teacher or student chat, {@code telegramAccount} («Ім’я (@nick)» of the account that linked it; {@code null}
     * for other chats and for teacher chats linked before it was recorded); {@code studentId} for a student chat.
     */
    public record BindingDto(UUID id, BindingType type, String chatId, String title, UUID groupId, String groupCode,
                             UUID teacherId, boolean digestEnabled, Instant createdAt, String telegramAccount,
                             UUID studentId) {

        static BindingDto of(ChatBinding binding) {
            return new BindingDto(binding.getId(), binding.getType(), ChatIds.mask(binding.getChatId()),
                    binding.getTitle(), binding.getGroupId(), binding.getGroupCode(), binding.getTeacherId(),
                    binding.isDigestEnabled(), binding.getCreatedAt(), binding.getTelegramAccount(),
                    binding.getStudentId());
        }
    }

    /**
     * Own Telegram of the signed-in teacher or student; {@code binding} is {@code null} until the bot is linked.
     * Additive for students (lane 1-4a): {@code audience} ({@code TEACHER|STUDENT}), {@code studentId},
     * {@code studentName} (first name) and {@code groupCode}; the teacher fields are then null and the other way
     * round.
     */
    public record MyBindingDto(UUID teacherId, String teacherName, boolean bound, BindingDto binding,
                               String botUsername, String botLink, BindingType audience, UUID studentId,
                               String studentName, String groupCode) {

        static MyBindingDto of(MyTelegramBinding.Status status, TelegramProperties telegram) {
            return new MyBindingDto(status.teacherId(), status.teacherName(), status.binding().isPresent(),
                    status.binding().map(BindingDto::of).orElse(null), telegram.botUsername(), telegram.botLink(),
                    status.audience(), status.studentId(), status.studentName(), status.groupCode());
        }
    }

    /**
     * {@code {code, deepLink, expiresAt}} of the contract plus {@code type}, {@code label} and, for
     * chats that can be groups, {@code groupLink} (adds the bot to a group with the code) and
     * {@code command} ({@code /bind CODE}).
     */
    public record BindingCodeDto(String code, String deepLink, Instant expiresAt, BindingType type, String label,
                                 String groupLink, String command) {

        static BindingCodeDto of(IssuedCode issued) {
            return new BindingCodeDto(issued.code(), issued.deepLink(), issued.expiresAt(), issued.target().type(),
                    issued.target().label(), issued.groupLink(), issued.command());
        }
    }
}
