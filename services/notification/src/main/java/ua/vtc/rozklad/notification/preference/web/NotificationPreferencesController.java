package ua.vtc.rozklad.notification.preference.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.notification.config.TokenRoles;
import ua.vtc.rozklad.notification.preference.Channel;
import ua.vtc.rozklad.notification.preference.DigestMode;
import ua.vtc.rozklad.notification.preference.NotificationAudience;
import ua.vtc.rozklad.notification.preference.NotificationKind;
import ua.vtc.rozklad.notification.preference.NotificationSettings;
import ua.vtc.rozklad.notification.preference.NotificationSettings.KindUpdate;
import ua.vtc.rozklad.notification.preference.NotificationSettings.QuietHoursValue;
import ua.vtc.rozklad.notification.preference.NotificationSettings.Update;
import ua.vtc.rozklad.notification.web.BusinessRuleException;

/**
 * The caller's own notification settings for every channel (ADMIN, TEACHER, STUDENT; diploma ROADMAP lane 0b-3a).
 * The account is always the token's {@code sub}. {@code /api/notify/email/me} stays as the e-mail facade over the
 * same settings.
 */
@RestController
@RequestMapping("/api/notify/preferences/me")
@Tag(name = "Налаштування сповіщень")
public class NotificationPreferencesController {

    private final NotificationSettings settings;

    public NotificationPreferencesController(NotificationSettings settings) {
        this.settings = settings;
    }

    @GetMapping
    @Operation(summary = "Мої налаштування сповіщень: канали, тихі години й види сповіщень")
    public PreferencesDto mine(@AuthenticationPrincipal Jwt jwt) {
        return PreferencesDto.of(settings.of(accountId(jwt), TokenRoles.of(jwt)));
    }

    @PutMapping
    @Operation(summary = "Зберегти налаштування сповіщень (409 PREFERENCES_CHANGED для застарілої версії)")
    public PreferencesDto update(@AuthenticationPrincipal Jwt jwt, @RequestBody UpdateRequest body) {
        return PreferencesDto.of(settings.update(accountId(jwt), TokenRoles.of(jwt),
                new Update(body.version(), body.telegramEnabled(), body.emailEnabled(), body.quietHours(),
                        body.kinds())));
    }

    static UUID accountId(Jwt jwt) {
        try {
            return UUID.fromString(jwt.getSubject());
        } catch (IllegalArgumentException | NullPointerException e) {
            throw new BusinessRuleException("account-unknown", "Обліковий запис не розпізнано. Увійдіть знову.");
        }
    }

    /**
     * {@code version}: from GET (0 before the first save), required; the master switches and quiet hours are
     * optional; {@code kinds}: only the kinds to change, each with only the channels to change.
     */
    public record UpdateRequest(Long version, Boolean telegramEnabled, Boolean emailEnabled,
                                QuietHoursValue quietHours, Map<String, KindUpdate> kinds) {
    }

    public record PreferencesDto(long version, List<ChannelDto> channels, QuietHoursValue quietHours,
                                 List<KindDto> kinds) {

        static PreferencesDto of(NotificationSettings.View view) {
            return new PreferencesDto(view.version(), view.channels().stream()
                    .map(channel -> new ChannelDto(channel.channel(), channel.available(), channel.enabled(),
                            channel.switchable()))
                    .toList(), QuietHoursValue.of(view.quietHours()), view.kinds().stream().map(KindDto::of).toList());
        }
    }

    /**
     * {@code available}: the server delivers through it at all (Telegram bot and mail server configured);
     * {@code enabled}: the person's master switch; the inbox is always on.
     */
    public record ChannelDto(Channel channel, boolean available, boolean enabled, boolean switchable) {
    }

    /**
     * {@code personal}: carries a student's data, so Telegram only in the person's private chat; {@code urgent}:
     * ignores quiet hours; {@code channels}: only the channels the kind uses.
     */
    public record KindDto(NotificationKind kind, NotificationAudience audience, String label, String description,
                          boolean personal, boolean urgent, List<KindChannelDto> channels,
                          List<DigestMode> digestModes, DigestMode digestMode, DigestMode defaultDigestMode) {

        static KindDto of(NotificationSettings.KindSetting setting) {
            NotificationKind kind = setting.kind();
            return new KindDto(kind, kind.audience(), kind.label(), kind.description(), kind.personal(), kind.urgent(),
                    setting.channels().stream()
                            .map(channel -> new KindChannelDto(channel.channel(), channel.enabled(),
                                    channel.defaultEnabled(), channel.switchable()))
                            .toList(),
                    kind.digestModes(), setting.digestMode(), kind.defaultDigestMode());
        }
    }

    public record KindChannelDto(Channel channel, boolean enabled, boolean defaultEnabled, boolean switchable) {
    }
}
