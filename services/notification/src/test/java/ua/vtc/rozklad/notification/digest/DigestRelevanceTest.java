package ua.vtc.rozklad.notification.digest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.notification.config.InfrastructureConfig;
import ua.vtc.rozklad.notification.config.StandClock;
import ua.vtc.rozklad.notification.delivery.DeliveryPurpose;
import ua.vtc.rozklad.notification.delivery.OutboundMessage;

/** Until when a queued morning schedule is still sent; the queue stamps its rows with real time. */
class DigestRelevanceTest {

    /** Friday 20.11.2026 07:30 in Kyiv. */
    private static final Instant MORNING = Instant.parse("2026-11-20T05:30:00Z");

    @Test
    void aDigestWaitsUntilNoonOfItsDay() {
        OutboundMessage digest = queuedAt(MORNING);

        assertThat(at(MORNING.plus(Duration.ofMinutes(269))).obsoleteReason(digest)).isEmpty();
        assertThat(at(MORNING.plus(Duration.ofMinutes(270))).obsoleteReason(digest)).contains(DigestRelevance.TOO_LATE);
        assertThat(at(MORNING.plus(Duration.ofDays(1))).obsoleteReason(digest)).contains(DigestRelevance.TOO_LATE);
    }

    /** The stand shows 07:30 while the real clock says 14:00: noon is the stand's noon. */
    @Test
    void onTheStandNoonIsTheStandsNoon() {
        Instant realAfternoon = Instant.parse("2026-11-14T12:00:00Z");
        OutboundMessage digest = queuedAt(realAfternoon);

        assertThat(standAt(realAfternoon, realAfternoon).obsoleteReason(digest)).isEmpty();
        assertThat(standAt(realAfternoon, realAfternoon.plus(Duration.ofMinutes(271))).obsoleteReason(digest))
                .contains(DigestRelevance.TOO_LATE);
    }

    private static DigestRelevance at(Instant now) {
        return new DigestRelevance(Clock.fixed(now, InfrastructureConfig.KYIV));
    }

    /** A stand that showed 20.11.2026 07:30 at the real moment {@code anchor}. */
    private static DigestRelevance standAt(Instant anchor, Instant realNow) {
        return new DigestRelevance(StandClock.create(Clock.fixed(realNow, InfrastructureConfig.KYIV),
                "2026-11-20T07:30", anchor.toString(), false));
    }

    private static OutboundMessage queuedAt(Instant createdAt) {
        OutboundMessage message = mock(OutboundMessage.class);
        when(message.getPurpose()).thenReturn(DeliveryPurpose.DIGEST);
        when(message.getCreatedAt()).thenReturn(createdAt);
        return message;
    }
}
