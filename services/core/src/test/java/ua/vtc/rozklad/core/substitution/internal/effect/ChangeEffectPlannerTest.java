package ua.vtc.rozklad.core.substitution.internal.effect;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;

import java.time.LocalDate;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.core.shared.error.ConflictException;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.substitution.internal.support.CatalogLookup;
import ua.vtc.rozklad.core.substitution.internal.support.SubstitutionCalendar;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonOrigin;
import ua.vtc.rozklad.core.timetable.LessonRepository;

class ChangeEffectPlannerTest {

    private static final LocalDate DAY = LocalDate.of(2026, 11, 5);
    private static final UUID SEMESTER = UUID.randomUUID();
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID ENGLISH = UUID.randomUUID();
    private static final UUID TMS = UUID.randomUUID();

    private final LessonRepository lessons = mock(LessonRepository.class);
    private final ChangeEffectPlanner planner = new ChangeEffectPlanner(lessons, mock(SubstitutionCalendar.class),
            mock(CatalogLookup.class));

    @Test
    void joinWhoseOtherLessonIsGoneIsNotAppliedAsAPlainReplacement() {
        Lesson subgroupLesson = lesson(1);
        Change join = replaceDiscipline(subgroupLesson, 0);
        // the joined lesson was removed by a refresh after a decline: the link is gone
        join.setJoinLessonId(null);

        assertThatThrownBy(() -> planner.plan(join)).isInstanceOf(ConflictException.class)
                .hasMessageContaining("Заняття цієї зміни вже немає в розкладі");
    }

    @Test
    void subgroupReplacementKeepsItsSubgroup() {
        Lesson subgroupLesson = lesson(2);

        ChangeEffect effect = planner.plan(replaceDiscipline(subgroupLesson, 2));

        assertThat(effect.created()).singleElement()
                .satisfies(planned -> assertThat(planned.subgroup()).isEqualTo(2));
    }

    private Lesson lesson(int subgroup) {
        Lesson lesson = new Lesson(SEMESTER, DAY, 1, GROUP, subgroup, ENGLISH, LessonOrigin.TEMPLATE);
        lesson.setTeacherId(UUID.randomUUID());
        UUID id = UUID.randomUUID();
        given(lessons.findById(id)).willReturn(Optional.of(lesson));
        lessonIds.put(lesson, id);
        return lesson;
    }

    private final java.util.Map<Lesson, UUID> lessonIds = new java.util.IdentityHashMap<>();

    private Change replaceDiscipline(Lesson original, int subgroup) {
        Change change = new Change(ChangeKind.REPLACE_DISCIPLINE, DAY, 1, 1, GROUP, subgroup, "admin");
        change.setOriginal(lessonIds.get(original), ENGLISH, original.getTeacherId(), null);
        change.setReplacement(TMS, UUID.randomUUID(), null);
        return change;
    }
}
