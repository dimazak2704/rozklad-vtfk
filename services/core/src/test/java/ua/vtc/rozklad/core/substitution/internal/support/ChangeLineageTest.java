package ua.vtc.rozklad.core.substitution.internal.support;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonOrigin;
import ua.vtc.rozklad.core.timetable.LessonRepository;

/** Which covers a block of pairs undoes: a block names no lesson, so its group, date, cohort and pairs decide. */
class ChangeLineageTest {

    private static final LocalDate DAY = LocalDate.of(2026, 12, 22);
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID DISCIPLINE = UUID.randomUUID();
    private static final UUID ABSENT = UUID.randomUUID();
    private static final UUID SUBSTITUTE = UUID.randomUUID();
    private static final UUID TRAINER = UUID.randomUUID();
    private static final UUID ROOM = UUID.randomUUID();

    private final LessonRepository repository = mock(LessonRepository.class);
    private final List<Change> done = new ArrayList<>();
    private final List<Lesson> lessons = new ArrayList<>();

    @BeforeEach
    void lessonsAreReadOnce() {
        given(repository.findAllByIdInOrChangeIdIn(any(), any())).willAnswer(call -> {
            Collection<?> ids = call.getArgument(0);
            Collection<?> creators = call.getArgument(1);
            return lessons.stream()
                    .filter(lesson -> ids.contains(lesson.getId()) || creators.contains(lesson.getChangeId())).toList();
        });
    }

    @Test
    void aPublishedBlockUndoesTheCoverItCancelledAlsoInAnotherRoom() {
        Change cover = cover(3, 0);
        Lesson covered = created(cover, 3, 0);
        assertThat(undone()).isEmpty();

        Change roomChange = change(ChangeKind.ROOM_CHANGE, 3, 3, 0);
        roomChange.setOriginal(covered.getId(), DISCIPLINE, SUBSTITUTE, ROOM);
        covered.cancel();
        Lesson moved = created(roomChange, 3, 0);
        block(1, 4, 0, ChangeStatus.APPLIED);
        moved.cancel();

        assertThat(undone()).containsExactly(new ChangeLineage.Cover(cover.getId(), SUBSTITUTE));
    }

    @Test
    void aConfirmedBlockUndoesTheCoverItIsGoingToCancel() {
        Change cover = cover(3, 0);
        created(cover, 3, 0);
        block(1, 4, 0, ChangeStatus.CONFIRMED);

        assertThat(undone()).containsExactly(new ChangeLineage.Cover(cover.getId(), SUBSTITUTE));
    }

    /** The pair after the block and the other subgroup's one take place; so does a cover given after the block. */
    @Test
    void coversBesideTheBlockStay() {
        created(cover(5, 0), 5, 0).cancel();
        created(cover(3, 2), 3, 2).cancel();
        created(cover(2, 1), 2, 1);
        block(1, 4, 1, ChangeStatus.APPLIED);

        assertThat(undone()).isEmpty();
    }

    /** The substitute's pair 5 was moved into pair 3: only a block over pair 3 takes it from him. */
    @Test
    void aCoverMovedToAnotherPairIsUndoneOnlyByABlockOverItsNewPair() {
        Change cover = cover(5, 0);
        Lesson covered = created(cover, 5, 0);
        Change swap = change(ChangeKind.SWAP, 3, 3, 0);
        swap.setOriginal(UUID.randomUUID(), DISCIPLINE, ABSENT, ROOM);
        swap.setReplacement(DISCIPLINE, SUBSTITUTE, ROOM);
        swap.setSwapLessonId(covered.getId());
        covered.cancel();
        Lesson moved = created(swap, 3, 0);
        block(5, 6, 0, ChangeStatus.APPLIED);
        assertThat(undone()).as("block over the pair he left").isEmpty();

        block(1, 4, 0, ChangeStatus.APPLIED);
        moved.cancel();
        assertThat(undone()).containsExactly(new ChangeLineage.Cover(cover.getId(), SUBSTITUTE));
    }

    @Test
    void withoutNamedLessonsAndBlocksNothingIsRead() {
        block(1, 4, 0, ChangeStatus.APPLIED);

        assertThat(undone()).isEmpty();
        verifyNoInteractions(repository);
    }

    private Collection<ChangeLineage.Cover> undone() {
        return ChangeLineage.of(done, repository).undoneCovers();
    }

    private Change cover(int pair, int subgroup) {
        Change cover = change(ChangeKind.REPLACE_TEACHER, pair, pair, subgroup);
        cover.setOriginal(UUID.randomUUID(), DISCIPLINE, ABSENT, ROOM);
        cover.setReplacement(DISCIPLINE, SUBSTITUTE, ROOM);
        return cover;
    }

    private void block(int from, int to, int subgroup, ChangeStatus status) {
        Change block = change(ChangeKind.BLOCK, from, to, subgroup);
        block.setReplacement(DISCIPLINE, TRAINER, ROOM);
        block.setStatus(status);
    }

    private Change change(ChangeKind kind, int from, int to, int subgroup) {
        Change change = new Change(kind, DAY, from, to, GROUP, subgroup, "admin");
        change.setStatus(ChangeStatus.APPLIED);
        done.add(change);
        return change;
    }

    private Lesson created(Change change, int pair, int subgroup) {
        Lesson lesson = new Lesson(UUID.randomUUID(), DAY, pair, GROUP, subgroup, DISCIPLINE, LessonOrigin.CHANGE);
        lesson.setTeacherId(SUBSTITUTE);
        lesson.setChangeId(change.getId());
        lessons.add(lesson);
        return lesson;
    }
}
