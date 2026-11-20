package ua.vtc.rozklad.notification.preference;

import java.time.Instant;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.delivery.Recipient;
import ua.vtc.rozklad.notification.preference.Route.Decision;
import ua.vtc.rozklad.notification.preference.Route.SkipReason;
import ua.vtc.rozklad.notification.shared.ChatIds;

/**
 * Decides where a notification goes (diploma ROADMAP §5.6, lane 0b-3a): per channel the kind's rule, the person's
 * master switch and choice; quiet hours for Telegram pushes of non-urgent kinds; and the personal-data invariant
 * ({@link TelegramTargetPolicy}): a personal kind reaches Telegram only through the private chat bound to the
 * addressed account. The inbox is never deferred. The delivery worker applies the same policy again right before
 * sending ({@link RoutedDeliveryCheck}).
 */
@Component
public class ChannelRouter {

    private static final Logger log = LoggerFactory.getLogger(ChannelRouter.class);

    private final NotificationPreferences preferences;
    private final TelegramTargets targets;

    public ChannelRouter(NotificationPreferences preferences, TelegramTargets targets) {
        this.preferences = preferences;
        this.targets = targets;
    }

    /**
     * @param account the addressed account with its teacher or student link
     * @param now     the moment of the decision (the domain clock of the sender); deferrals are on the same clock
     */
    public Route decide(Addressee account, NotificationKind kind, Instant now) {
        NotificationPreference preference = preferences.of(account.accountId());
        Map<Channel, Decision> channels = new EnumMap<>(Channel.class);
        for (Channel channel : Channel.values()) {
            channels.put(channel, decide(account, kind, now, preference, channel));
        }
        return new Route(kind, account, now, preference.digestMode(kind), channels);
    }

    private Decision decide(Addressee account, NotificationKind kind, Instant now, NotificationPreference preference,
                            Channel channel) {
        ChannelRule rule = kind.rule(channel);
        if (!rule.used()) {
            return Decision.skip(SkipReason.NOT_USED);
        }
        if (!preference.allows(kind, channel)) {
            return Decision.skip(preference.channelEnabled(channel) ? SkipReason.KIND_OFF : SkipReason.CHANNEL_OFF);
        }
        if (channel != Channel.TELEGRAM) {
            return Decision.send(List.of());
        }
        List<Recipient> chats = targets.chatsOf(account).stream()
                .filter(binding -> {
                    Optional<String> refusal = TelegramTargetPolicy.refusal(kind, binding, account);
                    refusal.ifPresent(reason -> log.debug("{} not routed to chat {}: {}", kind,
                            ChatIds.mask(binding.getChatId()), reason));
                    return refusal.isEmpty();
                })
                .map(Recipient::of)
                .toList();
        if (chats.isEmpty()) {
            return Decision.skip(SkipReason.NO_CHAT);
        }
        if (kind.urgent()) {
            return Decision.send(chats);
        }
        return preference.quietHours().endAfter(now)
                .map(end -> Decision.defer(end, chats))
                .orElseGet(() -> Decision.send(chats));
    }
}
