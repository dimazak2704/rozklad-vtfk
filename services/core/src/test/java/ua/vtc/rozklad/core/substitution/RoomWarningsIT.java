package ua.vtc.rozklad.core.substitution;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.ConfirmationDecision;
import ua.vtc.rozklad.contracts.RoomType;
import ua.vtc.rozklad.core.calendar.Semester;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.Room;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.load.LoadItem;
import ua.vtc.rozklad.core.shared.domain.ReasonCode;
import ua.vtc.rozklad.core.shared.error.ConflictDto;
import ua.vtc.rozklad.core.shared.error.ConflictDto.Severity;
import ua.vtc.rozklad.core.shared.error.ConflictException;
import ua.vtc.rozklad.core.shared.error.ConflictKind;
import ua.vtc.rozklad.core.shared.time.TimeConfig;
import ua.vtc.rozklad.core.substitution.fixture.ScheduleFixture;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeCommands;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeDto;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeReplies;
import ua.vtc.rozklad.core.substitution.internal.change.CreateChangeRequest;
import ua.vtc.rozklad.core.substitution.internal.change.UpdateChangeRequest;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonRepository;
import ua.vtc.rozklad.core.timetable.LessonStatus;

/**
 * Owner's rule for manual edits (DOMAIN §7): a room too small for the group or of another type than the
 * discipline needs is a SOFT warning the dispatcher accepts ({@code acceptWarnings}), not a refusal. A busy
 * room, teacher or group stays HARD and refuses the change with or without the flag; publication blocks
 * only on hard conflicts.
 */
@CoreIntegrationTest
class RoomWarningsIT {

    private static final LocalDate MONDAY = LocalDate.of(2026, 10, 19);
    /** Friday before {@link #MONDAY}: the pairs are still ahead, so the teacher can be asked again. */
    private static final Instant FRIDAY_BEFORE = LocalDate.of(2026, 10, 16).atTime(10, 0)
            .atZone(TimeConfig.KYIV).toInstant();
    private static final String TOO_SMALL = "Аудиторія 304 розрахована на 10 місць, а в групі 4КІ1 — 25 студентів";

    @Autowired
    private ChangeCommands commands;

    @Autowired
    private ChangeReplies replies;

    @Autowired
    private ChangePublication publication;

    @Autowired
    private ChangeRepository changes;

    @Autowired
    private LessonRepository lessons;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TestClock clock;

    private ScheduleFixture fixture;
    private Semester semester;
    private StudentGroup ki41;
    private Teacher krentsin;
    private Teacher nepyivoda;
    private Discipline stp;
    private Room room304;
    private Lesson lesson;
    private LoadItem stpLoad;

    @BeforeEach
    void schedule() {
        clock.stopAt(FRIDAY_BEFORE);
        fixture = new ScheduleFixture(transaction, entityManager, jdbc);
        semester = fixture.semester();
        ki41 = fixture.group("4КІ1", 4);
        krentsin = fixture.teacher("Кренцін М.Д.", "Кренцін");
        nepyivoda = fixture.teacher("Непийвода М.В.", "Непийвода");
        stp = fixture.discipline("СТП", "Сучасні технології проєктування");
        Room room6 = fixture.room("6");
        room304 = fixture.room("304");
        lesson = fixture.lesson(semester, MONDAY, 2, ki41, 0, stp, krentsin, room6);
        stpLoad = fixture.load(semester, ki41, stp, 40, krentsin);
        // 304 замала для групи: 10 місць на 25 студентів
        jdbc.update("UPDATE room SET capacity = 10 WHERE id = ?", room304.getId());
        jdbc.update("UPDATE student_group SET size = 25 WHERE id = ?", ki41.getId());
        fixture.setting("substitution.approvalMode", "AUTO");
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void tooSmallRoomIsAWarningThatRefusesUntilAccepted() {
        assertThatThrownBy(() -> commands.create(moveTo(room304, false), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> {
                    assertThat(conflict.getMessage()).contains("попередження");
                    assertThat(conflict.getConflicts()).singleElement().satisfies(warning -> {
                        assertThat(warning.kind()).isEqualTo(ConflictKind.CAPACITY);
                        assertThat(warning.severity()).isEqualTo(Severity.SOFT);
                        assertThat(warning.message()).isEqualTo(TOO_SMALL);
                        assertThat(warning.date()).isEqualTo(MONDAY);
                        assertThat(warning.pair()).isEqualTo(2);
                    });
                });
        assertThat(changes.count()).as("nothing saved without the dispatcher's consent").isZero();

        ChangeDto accepted = commands.create(moveTo(room304, true), "admin");

        assertThat(accepted.status()).isEqualTo(ChangeStatus.CONFIRMED);
        assertThat(accepted.replacement().room().id()).isEqualTo(room304.getId());
    }

    @Test
    void roomOfAnotherTypeIsAWarningToo() {
        jdbc.update("UPDATE room SET capacity = NULL WHERE id = ?", room304.getId());
        jdbc.update("UPDATE load_item SET required_room_type = ? WHERE id = ?", RoomType.COMPUTER_LAB.name(),
                stpLoad.getId());

        assertThatThrownBy(() -> commands.create(moveTo(room304, false), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .singleElement().satisfies(warning -> {
                            assertThat(warning.kind()).isEqualTo(ConflictKind.ROOM_TYPE);
                            assertThat(warning.severity()).isEqualTo(Severity.SOFT);
                            assertThat(warning.message()).isEqualTo(
                                    "Для дисципліни СТП потрібна аудиторія типу «Комп'ютерний клас», а 304 — «Навчальна аудиторія»");
                        }));

        assertThat(commands.create(moveTo(room304, true), "admin").replacement().room().id())
                .isEqualTo(room304.getId());
    }

    /** Unknown capacity (no room size or no group size) is no warning at all. */
    @Test
    void unknownCapacityIsNotChecked() {
        jdbc.update("UPDATE student_group SET size = NULL WHERE id = ?", ki41.getId());

        assertThat(commands.create(moveTo(room304, false), "admin").status()).isEqualTo(ChangeStatus.CONFIRMED);
    }

    @Test
    void busyRoomIsRefusedEvenWithAcceptedWarnings() {
        StudentGroup ki42 = fixture.group("4КІ2", 4);
        fixture.lesson(semester, MONDAY, 2, ki42, 0, stp, nepyivoda, room304);

        assertThatThrownBy(() -> commands.create(moveTo(room304, true), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> {
                    assertThat(conflict.getConflicts()).extracting(ConflictDto::kind, ConflictDto::severity)
                            .containsExactlyInAnyOrder(tuple(ConflictKind.ROOM, Severity.HARD),
                                    tuple(ConflictKind.CAPACITY, Severity.SOFT));
                    assertThat(conflict.getMessage()).doesNotContain("попередження");
                });
        assertThat(changes.count()).isZero();
    }

    @Test
    void publicationIsNotBlockedByAcceptedWarnings() {
        ChangeDto change = commands.create(moveTo(room304, true), "admin");
        fixture.publishedOrders(semester, List.of(MONDAY));
        UUID orderId = jdbc.queryForObject("SELECT id FROM order_document", UUID.class);

        transaction.executeWithoutResult(status -> publication.apply(List.of(change.id()), orderId, "admin"));

        assertThat(changes.findById(change.id()).orElseThrow().getStatus()).isEqualTo(ChangeStatus.APPLIED);
        assertThat(lessons.findAllByDateAndStatus(MONDAY, LessonStatus.SCHEDULED)).singleElement()
                .satisfies(moved -> assertThat(moved.getRoomId()).isEqualTo(room304.getId()));
    }

    @Test
    void editingKeepsAcceptedRoomButAsksAgainForANewUnsuitableOne() {
        ChangeDto change = commands.create(moveTo(room304, true), "admin");

        // та сама аудиторія: попередження вже прийняте, змінюється лише причина
        ChangeDto renamed = commands.update(change.id(), new UpdateChangeRequest(room304.getId(), ReasonCode.MUTUAL, null,
                change.version()), "admin");
        assertThat(renamed.replacement().room().id()).isEqualTo(room304.getId());

        Room room305 = fixture.room("305");
        jdbc.update("UPDATE room SET capacity = 12 WHERE id = ?", room305.getId());
        assertThatThrownBy(() -> commands.update(change.id(), new UpdateChangeRequest(room305.getId(), ReasonCode.MUTUAL,
                null, renamed.version()), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .extracting(ConflictDto::kind, ConflictDto::severity)
                        .containsExactly(tuple(ConflictKind.CAPACITY, Severity.SOFT)));

        ChangeDto moved = commands.update(change.id(), new UpdateChangeRequest(room305.getId(), ReasonCode.MUTUAL, null,
                renamed.version(), true), "admin");
        assertThat(moved.replacement().room().id()).isEqualTo(room305.getId());
    }

    /** A declined change asked again: the room's warnings were accepted when it was made, only hard conflicts count. */
    @Test
    void askingAgainDoesNotRepeatAcceptedWarnings() {
        fixture.setting("substitution.approvalMode", "CONFIRM");
        ChangeDto change = commands.create(new CreateChangeRequest(ChangeKind.REPLACE_TEACHER, MONDAY, 2, null,
                ki41.getId(), null, lesson.getId(), null, nepyivoda.getId(), room304.getId(), null, ReasonCode.ABSENT,
                null, null, null, null, null, true), "admin");
        assertThat(change.status()).isEqualTo(ChangeStatus.PENDING_CONFIRMATION);
        replies.replyFromBot(change.id(), nepyivoda.getId(), ConfirmationDecision.DECLINE, null);

        assertThat(commands.requestConfirmation(change.id(), "admin").status())
                .isEqualTo(ChangeStatus.PENDING_CONFIRMATION);
    }

    private CreateChangeRequest moveTo(Room room, boolean acceptWarnings) {
        return new CreateChangeRequest(ChangeKind.ROOM_CHANGE, MONDAY, 2, null, ki41.getId(), null, lesson.getId(),
                null, null, room.getId(), null, ReasonCode.OTHER, "Ремонт", null, null, null, null, acceptWarnings);
    }
}
