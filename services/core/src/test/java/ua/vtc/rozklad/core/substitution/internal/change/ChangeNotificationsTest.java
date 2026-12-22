package ua.vtc.rozklad.core.substitution.internal.change;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.ConfirmationDecision;
import ua.vtc.rozklad.contracts.events.SubstitutionConfirmationRequested;
import ua.vtc.rozklad.contracts.events.SubstitutionDetailsChanged;
import ua.vtc.rozklad.contracts.events.SubstitutionTeacherReplied;
import ua.vtc.rozklad.core.calendar.PairTime;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.shared.sse.SseAfterCommit;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.substitution.internal.support.CatalogLookup;
import ua.vtc.rozklad.core.substitution.internal.support.SubstitutionCalendar;

/** The events about a change over several pairs name the whole range, not only its first pair. */
class ChangeNotificationsTest {

    private static final LocalDate MONDAY = LocalDate.of(2026, 10, 19);
    private static final Map<Integer, PairTime> BELLS = Map.of(
            3, new PairTime(3, LocalTime.of(11, 0), LocalTime.of(12, 0)),
            4, new PairTime(4, LocalTime.of(12, 10), LocalTime.of(13, 10)));

    private final List<Object> published = new ArrayList<>();
    private final SubstitutionCalendar calendar = mock(SubstitutionCalendar.class);
    private final CatalogLookup catalog = mock(CatalogLookup.class);
    private final ChangeNotifications notifications = new ChangeNotifications(published::add,
            mock(SseAfterCommit.class), mock(ChangeViews.class), catalog, calendar,
            Clock.fixed(Instant.parse("2026-10-16T07:00:00Z"), ZoneOffset.UTC));

    private final StudentGroup group = new StudentGroup("1ОП2", 1, UUID.randomUUID());
    private final Teacher teacher = new Teacher("Погосян", "Погосян А.Г.", "Погосян");
    private final Discipline discipline = new Discipline("Безпека життєдіяльності", "БЖ");

    @BeforeEach
    void names() {
        given(catalog.teacher(any(UUID.class))).willReturn(teacher);
        given(catalog.discipline(any(UUID.class))).willReturn(discipline);
        given(catalog.group(any(UUID.class))).willReturn(group);
        given(calendar.pairTimes(MONDAY)).willReturn(BELLS);
    }

    @Test
    void requestNamesEveryPairOfTheChange() {
        notifications.confirmationRequested(additional(3, 4));

        assertThat(published).singleElement().isInstanceOfSatisfying(SubstitutionConfirmationRequested.class, event -> {
            assertThat(event.pair()).isEqualTo(3);
            assertThat(event.pairTo()).isEqualTo(4);
            assertThat(event.startsAt()).isEqualTo(LocalTime.of(11, 0));
            assertThat(event.endsAt()).isEqualTo(LocalTime.of(13, 10));
        });
    }

    /** Without bells the times say nothing about the range: only {@code pairTo} does. */
    @Test
    void requestWithoutBellsStillNamesEveryPair() {
        given(calendar.pairTimes(MONDAY)).willReturn(Map.of());

        notifications.confirmationRequested(additional(3, 4));

        assertThat(published).singleElement().isInstanceOfSatisfying(SubstitutionConfirmationRequested.class, event -> {
            assertThat(event.pair()).isEqualTo(3);
            assertThat(event.pairTo()).isEqualTo(4);
            assertThat(event.startsAt()).isNull();
            assertThat(event.endsAt()).isNull();
        });
    }

    @Test
    void newDetailsNameEveryPairOfTheChange() {
        notifications.detailsChanged(additional(3, 4));

        assertThat(published).singleElement().isInstanceOfSatisfying(SubstitutionDetailsChanged.class, event -> {
            assertThat(event.pair()).isEqualTo(3);
            assertThat(event.pairTo()).isEqualTo(4);
        });
    }

    @Test
    void teachersAnswerNamesEveryPairOfTheChange() {
        Change change = additional(3, 4);
        change.setStatus(ChangeStatus.APPLIED);
        change.recordAnswer(ConfirmationDecision.DECLINE, Instant.parse("2026-10-16T08:00:00Z"), null);

        notifications.teacherReplied(change);

        assertThat(published).singleElement().isInstanceOfSatisfying(SubstitutionTeacherReplied.class, event -> {
            assertThat(event.pair()).isEqualTo(3);
            assertThat(event.pairTo()).isEqualTo(4);
        });
    }

    @Test
    void lastPairOfASinglePairIsThePairItself() {
        notifications.confirmationRequested(additional(3, 3));

        assertThat(published).singleElement().isInstanceOfSatisfying(SubstitutionConfirmationRequested.class,
                event -> assertThat(event.lastPair()).isEqualTo(3));
    }

    private Change additional(int pairFrom, int pairTo) {
        Change change = new Change(ChangeKind.ADDITIONAL, MONDAY, pairFrom, pairTo, UUID.randomUUID(), 0, "admin");
        change.setReplacement(UUID.randomUUID(), UUID.randomUUID(), null);
        return change;
    }
}
