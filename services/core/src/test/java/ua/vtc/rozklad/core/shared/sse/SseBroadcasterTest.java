package ua.vtc.rozklad.core.shared.sse;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import ua.vtc.rozklad.core.shared.security.CurrentUser;
import ua.vtc.rozklad.core.shared.time.StandClock;

/** Limits of the realtime stream: how long one lives and how many may be open. */
class SseBroadcasterTest {

    private static final Instant NOW = Instant.parse("2026-11-14T08:00:00Z");
    private static final Instant IN_FIVE_MINUTES = NOW.plusSeconds(300);

    private final SseBroadcaster broadcaster = new SseBroadcaster(Clock.fixed(NOW, ZoneId.of("Europe/Kyiv")));

    @Test
    void aStreamEndsWhenItsAccessTokenExpires() {
        assertThat(broadcaster.subscribe(teacher(1), IN_FIVE_MINUTES).getTimeout()).isEqualTo(300_000L);
        assertThat(broadcaster.subscribe(teacher(2), NOW.plus(Duration.ofHours(10))).getTimeout())
                .as("never longer than the usual reconnect period").isEqualTo(Duration.ofMinutes(30).toMillis());
        assertThat(broadcaster.subscribe(teacher(3), NOW.minusSeconds(30)).getTimeout())
                .as("a token accepted within the clock skew gets a stream that closes at once").isEqualTo(1_000L);
        assertThat(broadcaster.subscribe(teacher(4), null).getTimeout()).isEqualTo(Duration.ofMinutes(30).toMillis());
    }

    @Test
    void tokenExpiryIsMeasuredInRealTimeNotInTheStandTime() {
        Clock real = Clock.fixed(NOW, ZoneId.of("Europe/Kyiv"));
        SseBroadcaster onStand = new SseBroadcaster(StandClock.create(real, "2026-11-20T10:00", NOW.toString(), false));

        assertThat(onStand.subscribe(teacher(1), IN_FIVE_MINUTES).getTimeout()).isEqualTo(300_000L);
    }

    @Test
    void oneAccountGetsAtMostTenStreams() {
        CurrentUser teacher = teacher(1);
        for (int tab = 0; tab < SseBroadcaster.MAX_STREAMS_PER_STAFF; tab++) {
            broadcaster.subscribe(teacher, IN_FIVE_MINUTES);
        }

        assertThatThrownBy(() -> broadcaster.subscribe(teacher, IN_FIVE_MINUTES))
                .isInstanceOfSatisfying(ErrorResponseException.class, error -> {
                    assertThat(error.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
                    assertThat(error.getHeaders().getFirst(HttpHeaders.RETRY_AFTER)).isEqualTo("30");
                    assertThat(error.getBody().getType()).hasToString("urn:rozklad:problem:too-many-requests");
                });
        assertThat(broadcaster.subscriberCount()).isEqualTo(10);

        broadcaster.subscribe(teacher(2), IN_FIVE_MINUTES);
        assertThat(broadcaster.subscriberCount()).isEqualTo(11);
    }

    /** Reloads leave streams whose browser is gone; they are noticed only when a write to them fails. */
    @Test
    void streamsLeftByReloadsDoNotCountTowardsTheCap() {
        CurrentUser teacher = teacher(1);
        List<SseEmitter> closedTabs = new ArrayList<>();
        for (int tab = 0; tab < SseBroadcaster.MAX_STREAMS_PER_STAFF; tab++) {
            closedTabs.add(broadcaster.subscribe(teacher, IN_FIVE_MINUTES));
        }
        broadcaster.subscribe(teacher(2), IN_FIVE_MINUTES);
        // the connection is gone but nothing has told the broadcaster yet: a write fails
        closedTabs.subList(0, 3).forEach(SseEmitter::complete);

        broadcaster.subscribe(teacher, IN_FIVE_MINUTES);
        assertThat(broadcaster.subscriberCount()).as("3 dead dropped, the reload added").isEqualTo(9);

        broadcaster.subscribe(teacher, IN_FIVE_MINUTES);
        broadcaster.subscribe(teacher, IN_FIVE_MINUTES);
        assertThatThrownBy(() -> broadcaster.subscribe(teacher, IN_FIVE_MINUTES))
                .as("ten live tabs still hit the cap")
                .isInstanceOfSatisfying(ErrorResponseException.class,
                        error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS));
        assertThat(broadcaster.subscriberCount()).as("ten tabs and the other account's stream").isEqualTo(11);
    }

    /** A fast reload opens the new stream before the old one is noticed as gone: the tab id replaces it. */
    @Test
    void aReloadOfTheSameTabReplacesItsStreamInsteadOfCountingIt() {
        CurrentUser teacher = teacher(1);
        UUID tab = UUID.randomUUID();
        SseEmitter otherTab = broadcaster.subscribe(teacher, IN_FIVE_MINUTES, UUID.randomUUID());
        SseEmitter previous = broadcaster.subscribe(teacher, IN_FIVE_MINUTES, tab);

        for (int reload = 0; reload < 3 * SseBroadcaster.MAX_STREAMS_PER_STAFF; reload++) {
            SseEmitter current = broadcaster.subscribe(teacher, IN_FIVE_MINUTES, tab);
            SseEmitter old = previous;
            assertThatThrownBy(() -> old.send(SseEmitter.event().comment("")))
                    .as("the replaced stream is ended").isInstanceOf(IllegalStateException.class);
            previous = current;
        }

        assertThat(broadcaster.subscriberCount()).as("the reloaded tab and the other tab").isEqualTo(2);
        broadcaster.sendToUser(teacher.id(), SseEventTypes.CHANGE_UPDATED, Map.of("id", "c"));
        assertThat(broadcaster.subscriberCount()).as("both streams are alive").isEqualTo(2);
        SseEmitter stillOpen = otherTab;
        assertThatCode(() -> stillOpen.send(SseEmitter.event().comment("")))
                .doesNotThrowAnyException();
    }

    @Test
    void theSameTabIdOfAnotherAccountReplacesNothing() {
        UUID tab = UUID.randomUUID();
        SseEmitter first = broadcaster.subscribe(teacher(1), IN_FIVE_MINUTES, tab);
        broadcaster.subscribe(teacher(2), IN_FIVE_MINUTES, tab);

        assertThat(broadcaster.subscriberCount()).isEqualTo(2);
        assertThatCode(() -> first.send(SseEmitter.event().comment("")))
                .doesNotThrowAnyException();
    }

    @Test
    void tenOtherTabsStillHitTheCapAndTheRefusedReloadEndsItsOldStream() {
        CurrentUser teacher = teacher(1);
        UUID tab = UUID.randomUUID();
        SseEmitter old = broadcaster.subscribe(teacher, IN_FIVE_MINUTES, tab);
        for (int other = 1; other < SseBroadcaster.MAX_STREAMS_PER_STAFF; other++) {
            broadcaster.subscribe(teacher, IN_FIVE_MINUTES, UUID.randomUUID());
        }

        assertThat(broadcaster.subscribe(teacher, IN_FIVE_MINUTES, tab)).as("a reload fits").isNotNull();
        assertThatThrownBy(() -> old.send(SseEmitter.event().comment(""))).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> broadcaster.subscribe(teacher, IN_FIVE_MINUTES, UUID.randomUUID()))
                .as("an eleventh tab does not")
                .isInstanceOfSatisfying(ErrorResponseException.class,
                        error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS));
        assertThat(broadcaster.subscriberCount()).isEqualTo(SseBroadcaster.MAX_STREAMS_PER_STAFF);
    }

    @Test
    void allStaffStreamsTogetherAreCappedSoTheServerKeepsConnectionsForEveryoneElse() {
        int users = SseBroadcaster.MAX_STAFF_STREAMS / SseBroadcaster.MAX_STREAMS_PER_STAFF;
        for (int user = 0; user < users; user++) {
            for (int tab = 0; tab < SseBroadcaster.MAX_STREAMS_PER_STAFF; tab++) {
                broadcaster.subscribe(teacher(user), IN_FIVE_MINUTES);
            }
        }

        assertThatThrownBy(() -> broadcaster.subscribe(teacher(users), IN_FIVE_MINUTES))
                .isInstanceOfSatisfying(ErrorResponseException.class, error -> {
                    assertThat(error.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                    assertThat(error.getHeaders().getFirst(HttpHeaders.RETRY_AFTER)).isEqualTo("30");
                });
        assertThat(broadcaster.subscriberCount()).isEqualTo(SseBroadcaster.MAX_STAFF_STREAMS);
        // студенти мають свій пул: повний пул персоналу їх не зачіпає
        broadcaster.subscribe(student(1), IN_FIVE_MINUTES);
    }

    @Test
    void studentsFillingTheirPoolNeverTakeTheStreamsOfTheDispatcherAndTeachers() {
        int students = SseBroadcaster.MAX_STUDENT_STREAMS / SseBroadcaster.MAX_STREAMS_PER_STUDENT;
        for (int student = 0; student < students; student++) {
            for (int tab = 0; tab < SseBroadcaster.MAX_STREAMS_PER_STUDENT; tab++) {
                broadcaster.subscribe(student(student), IN_FIVE_MINUTES);
            }
        }
        int rest = SseBroadcaster.MAX_STUDENT_STREAMS % SseBroadcaster.MAX_STREAMS_PER_STUDENT;
        for (int extra = 0; extra < rest; extra++) {
            broadcaster.subscribe(student(students), IN_FIVE_MINUTES);
        }
        assertThat(broadcaster.subscriberCount()).isEqualTo(SseBroadcaster.MAX_STUDENT_STREAMS);

        assertThatThrownBy(() -> broadcaster.subscribe(student(students + 1), IN_FIVE_MINUTES))
                .isInstanceOfSatisfying(ErrorResponseException.class, error ->
                        assertThat(error.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));

        broadcaster.subscribe(admin(), IN_FIVE_MINUTES);
        broadcaster.subscribe(teacher(1), IN_FIVE_MINUTES);
        // викладач, що водночас студент (заочник), — персонал: його потік у пулі персоналу
        broadcaster.subscribe(new CurrentUser(new UUID(2, 1), "teacher-student", Set.of("TEACHER", "STUDENT")),
                IN_FIVE_MINUTES);
        assertThat(broadcaster.subscriberCount()).isEqualTo(SseBroadcaster.MAX_STUDENT_STREAMS + 3);
    }

    @Test
    void oneStudentGetsAtMostThreeStreams() {
        CurrentUser student = student(1);
        for (int tab = 0; tab < SseBroadcaster.MAX_STREAMS_PER_STUDENT; tab++) {
            broadcaster.subscribe(student, IN_FIVE_MINUTES);
        }

        assertThatThrownBy(() -> broadcaster.subscribe(student, IN_FIVE_MINUTES))
                .isInstanceOfSatisfying(ErrorResponseException.class, error -> {
                    assertThat(error.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
                    assertThat(error.getBody().getDetail()).contains("3 вкладках");
                });
        assertThat(broadcaster.subscriberCount()).isEqualTo(3);
    }

    private static CurrentUser teacher(int number) {
        return new CurrentUser(new UUID(0, number), "teacher" + number, Set.of("TEACHER"));
    }

    private static CurrentUser student(int number) {
        return new CurrentUser(new UUID(1, number), "student" + number, Set.of("STUDENT"));
    }

    private static CurrentUser admin() {
        return new CurrentUser(new UUID(3, 1), "admin", Set.of("ADMIN"));
    }
}
