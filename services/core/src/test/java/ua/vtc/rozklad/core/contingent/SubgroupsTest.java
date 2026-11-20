package ua.vtc.rozklad.core.contingent;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.OptionalInt;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class SubgroupsTest {

    private static final UUID STUDENT = UUID.randomUUID();
    private static final UUID OTHER = UUID.randomUUID();
    private static final UUID ENGLISH = UUID.randomUUID();
    private static final UUID STP = UUID.randomUUID();
    private static final LocalDate SEP_1 = LocalDate.of(2026, 9, 1);
    private static final LocalDate OCT_31 = LocalDate.of(2026, 10, 31);
    private static final LocalDate NOV_2 = LocalDate.of(2026, 11, 2);

    @Test
    void disciplineAssignmentWinsOverTheDefault() {
        List<SubgroupSpan> spans = List.of(
                new SubgroupSpan(STUDENT, null, 1, SEP_1, null),
                new SubgroupSpan(STUDENT, ENGLISH, 2, SEP_1, null),
                new SubgroupSpan(OTHER, null, 2, SEP_1, null));

        assertThat(Subgroups.resolve(spans, STUDENT, ENGLISH, NOV_2)).isEqualTo(OptionalInt.of(2));
        assertThat(Subgroups.resolve(spans, STUDENT, STP, NOV_2)).isEqualTo(OptionalInt.of(1));
        assertThat(Subgroups.resolve(spans, OTHER, ENGLISH, NOV_2)).isEqualTo(OptionalInt.of(2));
    }

    @Test
    void historyIsResolvedByDate() {
        List<SubgroupSpan> spans = List.of(
                new SubgroupSpan(STUDENT, null, 1, SEP_1, OCT_31),
                new SubgroupSpan(STUDENT, null, 2, NOV_2, null));

        assertThat(Subgroups.resolve(spans, STUDENT, STP, OCT_31)).isEqualTo(OptionalInt.of(1));
        assertThat(Subgroups.resolve(spans, STUDENT, STP, NOV_2)).isEqualTo(OptionalInt.of(2));
        assertThat(Subgroups.resolve(spans, STUDENT, STP, LocalDate.of(2026, 11, 1))).isEmpty();
        assertThat(Subgroups.resolve(new ArrayList<>(), STUDENT, STP, NOV_2)).isEmpty();
    }

    @Test
    void rosterOrderFollowsTheUkrainianAlphabet() {
        StudentRef ivanenko = new StudentRef(UUID.randomUUID(), "Іваненко", "Олег", null);
        StudentRef abramenko = new StudentRef(UUID.randomUUID(), "Абраменко", "Яна", "Петрівна");
        StudentRef bondar = new StudentRef(UUID.randomUUID(), "Бондар", "Ігор", null);
        StudentRef gordiienko = new StudentRef(UUID.randomUUID(), "Гордієнко", "Ігор", null);

        assertThat(List.of(ivanenko, gordiienko, abramenko, bondar).stream().sorted(StudentRef.ROSTER_ORDER))
                .containsExactly(abramenko, bondar, gordiienko, ivanenko);
        assertThat(abramenko.shortName()).isEqualTo("Абраменко Я. П.");
        assertThat(ivanenko.shortName()).isEqualTo("Іваненко О.");
        assertThat(abramenko.fullName()).isEqualTo("Абраменко Яна Петрівна");
    }
}
