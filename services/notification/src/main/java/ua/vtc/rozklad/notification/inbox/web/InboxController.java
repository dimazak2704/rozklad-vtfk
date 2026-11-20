package ua.vtc.rozklad.notification.inbox.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.notification.inbox.Inbox;
import ua.vtc.rozklad.notification.inbox.InboxItem;
import ua.vtc.rozklad.notification.web.BusinessRuleException;

/**
 * The caller's own in-app inbox (ADMIN, TEACHER, STUDENT; CONTRACTS §6). The account is always the token's
 * {@code sub}; there is no way to name another account.
 */
@RestController
@RequestMapping("/api/notify/inbox")
@Validated
@Tag(name = "Центр сповіщень")
public class InboxController {

    private final Inbox inbox;

    public InboxController(Inbox inbox) {
        this.inbox = inbox;
    }

    @GetMapping
    @Operation(summary = "Мої сповіщення, новіші спершу (курсор nextCursor — наступна сторінка)")
    public InboxPageDto page(@AuthenticationPrincipal Jwt jwt,
                             @RequestParam(required = false) String cursor,
                             @RequestParam(defaultValue = "" + Inbox.DEFAULT_LIMIT) @Min(1) @Max(Inbox.MAX_LIMIT)
                             int limit) {
        Inbox.Page page = inbox.page(accountId(jwt), cursor, limit);
        return new InboxPageDto(page.items().stream().map(InboxItemDto::of).toList(), page.nextCursor());
    }

    @GetMapping("/unread-count")
    @Operation(summary = "Скільки моїх сповіщень ще не прочитано")
    public UnreadDto unreadCount(@AuthenticationPrincipal Jwt jwt) {
        return new UnreadDto(inbox.unread(accountId(jwt)));
    }

    @PostMapping("/{id}/read")
    @Operation(summary = "Позначити моє сповіщення прочитаним (повторно — без змін; чуже чи невідоме — 404)")
    public UnreadDto read(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return new UnreadDto(inbox.markRead(accountId(jwt), id));
    }

    @PostMapping("/read-all")
    @Operation(summary = "Позначити прочитаними всі мої сповіщення, що вже надійшли")
    public UnreadDto readAll(@AuthenticationPrincipal Jwt jwt) {
        return new UnreadDto(inbox.markAllRead(accountId(jwt)));
    }

    static UUID accountId(Jwt jwt) {
        try {
            return UUID.fromString(jwt.getSubject());
        } catch (IllegalArgumentException | NullPointerException e) {
            throw new BusinessRuleException("account-unknown", "Обліковий запис не розпізнано. Увійдіть знову.");
        }
    }

    /** {@code nextCursor}: opaque, {@code null} on the last page. */
    public record InboxPageDto(List<InboxItemDto> items, String nextCursor) {
    }

    /** {@code body} and {@code link} may be {@code null}; {@code link} is a path inside the web app. */
    public record InboxItemDto(UUID id, String kind, String title, String body, String link, Instant createdAt,
                               boolean read) {

        static InboxItemDto of(InboxItem item) {
            return new InboxItemDto(item.id(), item.kind(), item.title(), item.body(), item.link(), item.createdAt(),
                    item.read());
        }
    }

    public record UnreadDto(long unread) {
    }
}
