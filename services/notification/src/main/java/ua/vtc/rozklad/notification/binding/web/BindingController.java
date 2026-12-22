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
    @Operation(summary = "Чи прив’язано мій Telegram (викладач; 422 teacher-not-linked без викладача)")
    public MyBindingDto mine(@AuthenticationPrincipal Jwt jwt) {
        MyTelegramBinding.Status status = myBinding.of(jwt.getTokenValue());
        return new MyBindingDto(status.teacherId(), status.teacherName(), status.binding().isPresent(),
                status.binding().map(BindingDto::of).orElse(null), telegram.botUsername(), telegram.botLink());
    }

    @DeleteMapping("/me")
    @Operation(summary = "Відв’язати мій Telegram (викладач; 204 і тоді, коли нічого не прив’язано)")
    public ResponseEntity<Void> unlinkMine(@AuthenticationPrincipal Jwt jwt) {
        myBinding.unlink(jwt.getTokenValue());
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
        Caller caller = new Caller(accountId(jwt), TokenRoles.of(jwt), jwt.getTokenValue());
        return BindingCodeDto.of(codeRequests.create(request.type(), request.groupId(), request.teacherId(), caller));
    }

    /** The token's {@code sub}; {@code null} when it is no account id. */
    private static UUID accountId(Jwt jwt) {
        try {
            return UUID.fromString(jwt.getSubject());
        } catch (IllegalArgumentException | NullPointerException e) {
            return null;
        }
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

    public record BindingCodeRequest(@NotNull(message = "Оберіть тип прив’язки.") BindingType type, UUID groupId,
                                     UUID teacherId) {
    }

    /**
     * {@code chatId} is masked. Additive to the contract: {@code groupCode}, {@code digestEnabled} and, for a
     * teacher chat, {@code telegramAccount} («Ім’я (@nick)» of the account that linked it; {@code null} for other
     * chats and for teacher chats linked before it was recorded).
     */
    public record BindingDto(UUID id, BindingType type, String chatId, String title, UUID groupId, String groupCode,
                             UUID teacherId, boolean digestEnabled, Instant createdAt, String telegramAccount) {

        static BindingDto of(ChatBinding binding) {
            return new BindingDto(binding.getId(), binding.getType(), ChatIds.mask(binding.getChatId()),
                    binding.getTitle(), binding.getGroupId(), binding.getGroupCode(), binding.getTeacherId(),
                    binding.isDigestEnabled(), binding.getCreatedAt(), binding.getTelegramAccount());
        }
    }

    /** Own Telegram of the signed-in teacher; {@code binding} is {@code null} until the bot is linked. */
    public record MyBindingDto(UUID teacherId, String teacherName, boolean bound, BindingDto binding,
                               String botUsername, String botLink) {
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
