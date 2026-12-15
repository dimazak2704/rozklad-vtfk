package ua.vtc.rozklad.core.timetable;

import static ua.vtc.rozklad.core.timetable.TimetableItData.persist;

import jakarta.persistence.EntityManager;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZonedDateTime;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.client.RestTestClient;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.contracts.RoomType;
import ua.vtc.rozklad.core.catalog.Building;
import ua.vtc.rozklad.core.catalog.Room;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.shared.time.TimeConfig;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;

/**
 * {@code GET /api/public/rooms/free}: dated lessons decide. On Wednesday 18.11.2026, pair 2 (09:40–10:40 by the test
 * bells): lab 6 has a lesson; 304 had one, but a published change cancelled it and moved it to pair 3; 305 has an
 * online lesson only; the sports hall (3 groups at once) hosts one stream of two groups and one more group; the
 * sports ground (2 at once) is full; room 999 is inactive.
 */
@CoreIntegrationTest
class FreeRoomsIT {

    /** Wednesday 18.11.2026, 10:00 in Kyiv: during the 2nd pair. */
    private static final ZonedDateTime DURING_PAIR_2 = ZonedDateTime.of(2026, 11, 18, 10, 0, 0, 0, TimeConfig.KYIV);
    private static final LocalDate DAY = DURING_PAIR_2.toLocalDate();

    @Autowired
    private RestTestClient client;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private EntityManager em;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TestClock clock;

    private TimetableItData data;
    private Room room305;
    private Room gym;
    private Room ground;

    @BeforeEach
    void lessons() {
        clock.stopAt(DURING_PAIR_2.toInstant());
        data = new TimetableItData(DAY).create(transaction, em);
        transaction.executeWithoutResult(status -> {
            Building first = persist(em, new Building("Корпус 1"));
            Building second = persist(em, new Building("Корпус 2"));
            em.find(Room.class, data.lab6.getId()).setBuildingId(first.getId());
            em.find(Room.class, data.room304.getId()).setBuildingId(first.getId());
            room305 = room("305", RoomType.CLASSROOM, 1);
            room305.setBuildingId(second.getId());
            gym = room("с.з.", RoomType.GYM, 3);
            ground = room("с.п.", RoomType.SPORTS_GROUND, 2);
            room("999", RoomType.CLASSROOM, 1).setActive(false);

            lesson(data.group4ki1, 2, data.lab6, LessonOrigin.TEMPLATE);
            // опублікована зміна: заняття 4КІ2 з 2-ї пари в 304 скасоване й поставлене на 3-тю пару
            lesson(data.group4ki2, 2, data.room304, LessonOrigin.TEMPLATE).cancel();
            lesson(data.group4ki2, 3, data.room304, LessonOrigin.CHANGE);
            lesson(group("3КІ1"), 2, room305, LessonOrigin.TEMPLATE).setOnline(true);
            UUID stream = UUID.randomUUID();
            lesson(group("1КІ1"), 2, gym, LessonOrigin.TEMPLATE).setStreamId(stream);
            lesson(group("1КІ2"), 2, gym, LessonOrigin.TEMPLATE).setStreamId(stream);
            lesson(group("1КІ3"), 2, gym, LessonOrigin.TEMPLATE);
            lesson(group("2КІ1"), 2, ground, LessonOrigin.TEMPLATE);
            lesson(group("2КІ2"), 2, ground, LessonOrigin.TEMPLATE);
        });
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        TimetableItData.cleanUp(jdbc);
        jdbc.execute("TRUNCATE building CASCADE");
    }

    @Test
    void listsRoomsFreeAtThePairByBuildingWithFreePlaces() {
        client.get().uri("/api/public/rooms/free?date={date}&pair=2", DAY)
                .exchange()
                .expectStatus().isOk()
                .expectHeader().valueEquals(HttpHeaders.VARY, HttpHeaders.AUTHORIZATION)
                .expectBody()
                .jsonPath("$.date").isEqualTo("2026-11-18")
                .jsonPath("$.pair").isEqualTo(2)
                .jsonPath("$.startsAt").isEqualTo("09:40")
                .jsonPath("$.endsAt").isEqualTo("10:40")
                .jsonPath("$.studyDay").isEqualTo(true)
                .jsonPath("$.pairs.length()").isEqualTo(4)
                // лабораторія 6 зайнята, с.п. заповнений (2 з 2), 999 неактивна
                .jsonPath("$.rooms.length()").isEqualTo(3)
                // скасоване заняття звільнило 304
                .jsonPath("$.rooms[0].name").isEqualTo("304")
                .jsonPath("$.rooms[0].building").isEqualTo("Корпус 1")
                .jsonPath("$.rooms[0].type").isEqualTo("CLASSROOM")
                .jsonPath("$.rooms[0].capacity").isEqualTo(32)
                .jsonPath("$.rooms[0].freePlaces").isEqualTo(1)
                // онлайн-заняття аудиторію не займає
                .jsonPath("$.rooms[1].name").isEqualTo("305")
                .jsonPath("$.rooms[1].building").isEqualTo("Корпус 2")
                // потік із двох груп займає зал один раз: 3 − 2 = 1 місце для групи
                .jsonPath("$.rooms[2].name").isEqualTo("с.з.")
                .jsonPath("$.rooms[2].building").isEmpty()
                .jsonPath("$.rooms[2].maxParallel").isEqualTo(3)
                .jsonPath("$.rooms[2].freePlaces").isEqualTo(1);
    }

    @Test
    void lessonPutByAPublishedChangeOccupiesItsRoom() {
        client.get().uri("/api/public/rooms/free?date={date}&pair=3", DAY)
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.rooms[?(@.name == '304')]").isEmpty()
                .jsonPath("$.rooms[?(@.name == '6')]").isNotEmpty()
                .jsonPath("$.rooms[?(@.name == 'с.п.')].freePlaces").isEqualTo(2)
                .jsonPath("$.rooms[?(@.name == '999')]").isEmpty();
    }

    @Test
    void withoutParametersTakesTodayAndTheCurrentOrNextPair() {
        client.get().uri("/api/public/rooms/free")
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.date").isEqualTo("2026-11-18")
                .jsonPath("$.pair").isEqualTo(2);

        // перерва 10:40–11:00: наступна пара
        clock.stopAt(DAY.atTime(LocalTime.of(10, 45)).atZone(TimeConfig.KYIV).toInstant());
        client.get().uri("/api/public/rooms/free")
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.pair").isEqualTo(3)
                .jsonPath("$.startsAt").isEqualTo("11:00");

        // пари скінчилися, а для іншої дати — перша пара
        clock.stopAt(DAY.atTime(LocalTime.of(18, 0)).atZone(TimeConfig.KYIV).toInstant());
        client.get().uri("/api/public/rooms/free")
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.pair").isEqualTo(1);
        client.get().uri("/api/public/rooms/free?date={date}", DAY.plusDays(1))
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.date").isEqualTo(DAY.plusDays(1).toString())
                .jsonPath("$.pair").isEqualTo(1);
    }

    @Test
    void onAWeekendEveryActiveRoomIsFreeAndThereAreNoBells() {
        client.get().uri("/api/public/rooms/free?date={date}&pair=2", DAY.plusDays(3))
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.studyDay").isEqualTo(false)
                .jsonPath("$.pairs").isEmpty()
                .jsonPath("$.startsAt").isEmpty()
                .jsonPath("$.rooms.length()").isEqualTo(5);
    }

    @Test
    void badParametersAreA400ProblemDetail() {
        client.get().uri("/api/public/rooms/free?date={date}&pair=9", DAY)
                .exchange()
                .expectStatus().isBadRequest()
                .expectHeader().contentTypeCompatibleWith("application/problem+json")
                .expectBody()
                .jsonPath("$.type").isEqualTo("urn:rozklad:problem:validation")
                .jsonPath("$.errors[0].field").isEqualTo("pair");
        client.get().uri("/api/public/rooms/free?pair=0")
                .exchange()
                .expectStatus().isBadRequest()
                .expectBody()
                .jsonPath("$.errors[0].field").isEqualTo("pair");
        client.get().uri("/api/public/rooms/free?pair=друга")
                .exchange()
                .expectStatus().isBadRequest()
                .expectBody()
                .jsonPath("$.errors[0].field").isEqualTo("pair");
        client.get().uri("/api/public/rooms/free?date=18.11.2026")
                .exchange()
                .expectStatus().isBadRequest()
                .expectBody()
                .jsonPath("$.type").isEqualTo("urn:rozklad:problem:validation")
                .jsonPath("$.errors[0].field").isEqualTo("date");
    }

    /** Occupancy is the room schedule with substitutions: a visitor gets the same weeks as schedules. */
    @Test
    void aVisitorCannotOpenADateBeforeThePublicWeeks() {
        client.get().uri("/api/public/rooms/free?date={date}&pair=2", DAY.minusWeeks(3))
                .exchange()
                .expectStatus().isNotFound()
                .expectBody()
                .jsonPath("$.type").isEqualTo("urn:rozklad:problem:history-not-public");
    }

    private Room room(String name, RoomType type, int maxParallel) {
        Room room = new Room(name, type);
        room.setMaxParallel(maxParallel);
        return persist(em, room);
    }

    private StudentGroup group(String code) {
        return persist(em, new StudentGroup(code, Character.getNumericValue(code.charAt(0)),
                data.group4ki1.getSpecialtyId()));
    }

    private Lesson lesson(StudentGroup group, int pair, Room room, LessonOrigin origin) {
        Lesson lesson = new Lesson(data.semester.getId(), DAY, pair, group.getId(), 0, data.stp.getId(), origin);
        lesson.setRoom(room.getId(), room.isExclusive());
        return persist(em, lesson);
    }
}
