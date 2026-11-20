package ua.vtc.rozklad.notification.preference;

import java.time.Duration;
import java.time.Instant;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import ua.vtc.rozklad.notification.delivery.Recipient;

/**
 * Where one notification of {@code kind} for {@code to} goes, decided at {@code decidedAt}: one decision per channel
 * and the person's digest mode for the kind. The sender acts on it (inbox item, Telegram through
 * {@link RoutedTelegram}, letter); the router itself sends nothing.
 */
public record Route(NotificationKind kind, Addressee to, Instant decidedAt, DigestMode digestMode,
                    Map<Channel, Decision> channels) {

    public Route {
        Objects.requireNonNull(kind, "kind");
        Objects.requireNonNull(to, "to");
        Objects.requireNonNull(decidedAt, "decidedAt");
        Objects.requireNonNull(digestMode, "digestMode");
        Map<Channel, Decision> copy = new EnumMap<>(Channel.class);
        copy.putAll(channels);
        if (copy.size() != Channel.values().length) {
            throw new IllegalArgumentException("a route decides every channel");
        }
        channels = Map.copyOf(copy);
    }

    public Decision channel(Channel channel) {
        return channels.get(channel);
    }

    /** Whether anything goes out now or later. */
    public boolean delivers() {
        return channels.values().stream().anyMatch(decision -> decision.verdict() != Verdict.SKIP);
    }

    public enum Verdict {
        /** Send now. */
        SEND,
        /** Send at {@code notBefore} (quiet hours). */
        DEFER,
        /** Do not send through this channel. */
        SKIP
    }

    /** Why a channel is skipped. */
    public enum SkipReason {
        /** The kind never uses this channel. */
        NOT_USED,
        /** The person switched the whole channel off. */
        CHANNEL_OFF,
        /** The person switched this kind off on this channel. */
        KIND_OFF,
        /** No chat of the person may receive this kind. */
        NO_CHAT
    }

    /**
     * One channel's decision. {@code chats}: the Telegram chats that may receive it (empty for other channels);
     * {@code notBefore}: set for DEFER, on the same clock as {@code decidedAt}.
     */
    public record Decision(Verdict verdict, Instant notBefore, SkipReason reason, List<Recipient> chats) {

        public Decision {
            Objects.requireNonNull(verdict, "verdict");
            chats = chats == null ? List.of() : List.copyOf(chats);
            if ((verdict == Verdict.DEFER) != (notBefore != null)) {
                throw new IllegalArgumentException("notBefore goes with DEFER only");
            }
            if ((verdict == Verdict.SKIP) != (reason != null)) {
                throw new IllegalArgumentException("a reason goes with SKIP only");
            }
        }

        static Decision send(List<Recipient> chats) {
            return new Decision(Verdict.SEND, null, null, chats);
        }

        static Decision defer(Instant notBefore, List<Recipient> chats) {
            return new Decision(Verdict.DEFER, notBefore, null, chats);
        }

        static Decision skip(SkipReason reason) {
            return new Decision(Verdict.SKIP, null, reason, List.of());
        }

        /** How long to wait after {@code decidedAt}: zero unless deferred. */
        public Duration delayAfter(Instant decidedAt) {
            return verdict == Verdict.DEFER ? Duration.between(decidedAt, notBefore) : Duration.ZERO;
        }
    }
}
