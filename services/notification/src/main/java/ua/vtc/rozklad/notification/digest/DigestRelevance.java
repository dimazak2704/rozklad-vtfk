package ua.vtc.rozklad.notification.digest;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalTime;
import java.time.ZonedDateTime;
import java.util.Optional;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.config.InfrastructureConfig;
import ua.vtc.rozklad.notification.config.StandClock;
import ua.vtc.rozklad.notification.delivery.DeliveryPurpose;
import ua.vtc.rozklad.notification.delivery.OutboundMessage;
import ua.vtc.rozklad.notification.delivery.OutboundRelevance;

/**
 * «Доброго ранку! Розклад на сьогодні» waits out a Telegram outage only until noon of its own day: later it is
 * useless, and the next morning it would name the wrong day.
 */
@Component
class DigestRelevance implements OutboundRelevance {

    static final String TOO_LATE = "Неактуальне: ранковий розклад уже не на часі.";

    private final Clock clock;
    /** The queue stamps its rows with real time; on the stand the digest and its noon follow the stand time. */
    private final Duration standOffset;

    DigestRelevance(Clock clock) {
        this.clock = clock;
        this.standOffset = clock instanceof StandClock stand ? stand.offset() : Duration.ZERO;
    }

    @Override
    public Optional<String> obsoleteReason(OutboundMessage message) {
        if (message.getPurpose() != DeliveryPurpose.DIGEST) {
            return Optional.empty();
        }
        ZonedDateTime noon = message.getCreatedAt().plus(standOffset).atZone(InfrastructureConfig.KYIV)
                .with(LocalTime.NOON);
        return clock.instant().isBefore(noon.toInstant()) ? Optional.empty() : Optional.of(TOO_LATE);
    }
}
