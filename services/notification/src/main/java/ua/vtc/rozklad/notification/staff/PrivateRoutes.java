package ua.vtc.rozklad.notification.staff;

import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import ua.vtc.rozklad.notification.delivery.Recipient;
import ua.vtc.rozklad.notification.preference.Channel;
import ua.vtc.rozklad.notification.preference.Route;
import ua.vtc.rozklad.notification.preference.Route.Decision;
import ua.vtc.rozklad.notification.preference.Route.SkipReason;
import ua.vtc.rozklad.notification.preference.Route.Verdict;
import ua.vtc.rozklad.notification.shared.ChatIds;

/**
 * Staff reminders and summaries go to a person's private chat only (DEC: per-person data never reaches a group):
 * the router already offers only the person's own bindings, this also drops any group chat among them. A deferred
 * Telegram decision (quiet hours) is dropped too: by morning the reminder is stale and the inbox already holds it.
 */
final class PrivateRoutes {

    private PrivateRoutes() {
    }

    static Route privateNow(Route route) {
        Decision telegram = route.channel(Channel.TELEGRAM);
        if (telegram.verdict() == Verdict.SKIP) {
            return route;
        }
        List<Recipient> chats = telegram.chats().stream().filter(chat -> ChatIds.isPrivate(chat.chatId())).toList();
        Decision changed = telegram.verdict() == Verdict.DEFER || chats.isEmpty()
                ? new Decision(Verdict.SKIP, null, SkipReason.NO_CHAT, List.of())
                : new Decision(Verdict.SEND, null, null, chats);
        Map<Channel, Decision> channels = new EnumMap<>(route.channels());
        channels.put(Channel.TELEGRAM, changed);
        return new Route(route.kind(), route.to(), route.decidedAt(), route.digestMode(), channels);
    }

    static boolean sends(Route route, Channel channel) {
        return route.channel(channel).verdict() == Verdict.SEND;
    }
}
