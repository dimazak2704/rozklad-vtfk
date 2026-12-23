package ua.vtc.rozklad.core.substitution.internal.change;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.core.substitution.AbsenceRepository;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.substitution.ChangeRepository;
import ua.vtc.rozklad.core.substitution.internal.effect.AbsentSubstitutes;
import ua.vtc.rozklad.core.substitution.internal.effect.ChangeEffectPlanner;
import ua.vtc.rozklad.core.substitution.internal.effect.DatedSlotChecker;
import ua.vtc.rozklad.core.substitution.internal.effect.SubstituteRooms;
import ua.vtc.rozklad.core.substitution.internal.support.CatalogLookup;
import ua.vtc.rozklad.core.substitution.internal.support.SubstitutionCalendar;
import ua.vtc.rozklad.core.timetable.LessonRepository;

/** The order of the date locks, which no result shows: two transactions in different orders deadlock. */
class ChangeCommandsTest {

    private static final LocalDate MONDAY = LocalDate.of(2026, 10, 19);

    private final ChangeRepository changes = mock(ChangeRepository.class);
    private final ChangeWorkflow workflow = mock(ChangeWorkflow.class);
    private final ChangeCommands commands = new ChangeCommands(changes, mock(AbsenceRepository.class),
            mock(LessonRepository.class), mock(CatalogLookup.class), mock(SubstitutionCalendar.class),
            mock(ChangeEffectPlanner.class), mock(DatedSlotChecker.class), workflow, mock(ChangeNotifications.class),
            mock(ChangeViews.class), mock(AbsentSubstitutes.class), mock(SubstituteRooms.class), Clock.systemUTC());

    @Test
    void cancellingTheChangesOfAnAbsenceLocksItsDatesInAscendingOrderFirst() {
        UUID absence = UUID.randomUUID();
        Change wednesday = open(MONDAY.plusDays(2));
        Change monday = open(MONDAY);
        Change kept = open(MONDAY.plusDays(1));
        when(changes.findAllByAbsenceId(absence)).thenReturn(List.of(wednesday, monday, open(MONDAY), kept));

        commands.cancelForAbsence(absence, change -> change != kept, "admin", "Відсутність скасовано");

        InOrder order = inOrder(changes, workflow);
        order.verify(changes).lockDecisionsOf(MONDAY);
        order.verify(changes).lockDecisionsOf(MONDAY.plusDays(2));
        order.verify(workflow).moveTo(wednesday, ChangeStatus.CANCELLED, "admin", "Відсутність скасовано");
        order.verify(workflow).moveTo(monday, ChangeStatus.CANCELLED, "admin", "Відсутність скасовано");
        verify(workflow, never()).moveTo(eq(kept), any(), any(), any());
        verify(changes, never()).lockDecisionsOf(MONDAY.plusDays(1));
    }

    private static Change open(LocalDate date) {
        Change change = new Change(ChangeKind.CANCEL, date, 1, 1, UUID.randomUUID(), 0, "admin");
        change.setStatus(ChangeStatus.CONFIRMED);
        return change;
    }
}
