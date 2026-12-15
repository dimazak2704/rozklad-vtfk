package ua.vtc.rozklad.core.order;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import jakarta.persistence.EntityManager;
import java.time.Duration;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.stream.Collectors;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.core.AmqpAdmin;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.client.RestTestClient;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.OrderKind;
import ua.vtc.rozklad.contracts.OrderStatus;
import ua.vtc.rozklad.contracts.events.OrderPayload;
import ua.vtc.rozklad.contracts.events.OrderPublished;
import ua.vtc.rozklad.contracts.events.RozkladEvents;
import ua.vtc.rozklad.contracts.events.ScheduleChangeReason;
import ua.vtc.rozklad.contracts.events.ScheduleChanged;
import ua.vtc.rozklad.core.accounting.TeacherActivity;
import ua.vtc.rozklad.core.accounting.TeacherActivityProvider;
import ua.vtc.rozklad.core.calendar.CalendarPeriodKind;
import ua.vtc.rozklad.core.calendar.Semester;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.Room;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.order.internal.draft.OrderDrafts;
import ua.vtc.rozklad.core.order.internal.publish.OrderPublication;
import ua.vtc.rozklad.core.order.internal.view.OrderDto;
import ua.vtc.rozklad.core.shared.domain.ReasonCode;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.ConflictDto;
import ua.vtc.rozklad.core.shared.error.ConflictException;
import ua.vtc.rozklad.core.shared.error.ConflictKind;
import ua.vtc.rozklad.core.substitution.ChangeRepository;
import ua.vtc.rozklad.core.substitution.PreferenceKind;
import ua.vtc.rozklad.core.substitution.fixture.EventProbe;
import ua.vtc.rozklad.core.substitution.fixture.ScheduleFixture;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeCommands;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeDto;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeViews;
import ua.vtc.rozklad.core.substitution.internal.change.CreateChangeRequest;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonConflictChecker;
import ua.vtc.rozklad.core.timetable.LessonOrigin;
import ua.vtc.rozklad.core.timetable.LessonRepository;
import ua.vtc.rozklad.core.timetable.LessonStatus;

/**
 * The real order №35 of 19.10.2026 (DOMAIN §11) rebuilt from changes: the draft with the exact
 * college texts, publication with the 35th number of the semester, the lessons it applies, the
 * events it sends, a correction under the same number, a stale draft and a conflict found at publication.
 */
@CoreIntegrationTest
class OrderPublicationIT {

    private static final LocalDate MONDAY = LocalDate.of(2026, 10, 19);
    private static final Duration WAIT = Duration.ofSeconds(15);
    /**
     * Statements of publishing order №35 (8 changes): 130 to 160 before the conflict check, the SSE
     * views and the absence check read once per order, 89 measured after. The rest is the writes,
     * one lock per group-day and the calendar of the block and the extra pair. The outbox completes
     * events on other threads meanwhile, so the count varies by a few statements.
     */
    private static final long PUBLICATION_BUDGET = 100;

    @Autowired
    private ChangeCommands changeCommands;

    @Autowired
    private OrderDrafts drafts;

    @Autowired
    private OrderPublication publication;

    @Autowired
    private ChangeRepository changes;

    @Autowired
    private ChangeViews changeViews;

    @Autowired
    private LessonRepository lessons;

    @Autowired
    private OrderDocumentRepository orders;

    @Autowired
    private OrderRevisionRepository revisions;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private AmqpAdmin amqpAdmin;

    @Autowired
    private RabbitTemplate rabbitTemplate;

    @Autowired
    private RestTestClient client;

    @Autowired
    private TestClock clock;

    @Autowired
    private TeacherActivityProvider teacherActivity;

    @Autowired
    private LessonConflictChecker datedConflicts;

    private ScheduleFixture fixture;
    private Semester semester;
    private StudentGroup tk1;
    private StudentGroup ki12;
    private StudentGroup m1;
    private StudentGroup op12;
    private StudentGroup f3;
    private StudentGroup ki41;
    private StudentGroup ki42;
    private Teacher krysak;
    private Teacher prokopchuk;
    private Teacher nepyivoda;
    private Lesson tk1EnglishFirstSubgroup;
    private Lesson ki12English;
    private Lesson m1English;
    private Lesson f3English;
    private Lesson ki41Stp;
    private Lesson ki42Stp;
    private Lesson ki41Ndks;
    private Discipline zu;
    private Discipline bzh;
    private Discipline ndks;
    private Discipline opcz;
    private Teacher yemelianenko;
    private Teacher pohosian;
    private Teacher hanza;
    private Room room204;
    private Room room403;
    private Room room12;

    @BeforeEach
    void collegeDay() {
        fixture = new ScheduleFixture(transaction, entityManager, jdbc);
        semester = fixture.semester();
        tk1 = fixture.group("1ТК1", 1);
        ki12 = fixture.group("1КІ2", 1);
        m1 = fixture.group("1М", 1);
        op12 = fixture.group("1ОП2", 1);
        StudentGroup ki23 = fixture.group("2КІ3", 2);
        f3 = fixture.group("3Ф", 3);
        ki41 = fixture.group("4КІ1", 4);
        ki42 = fixture.group("4КІ2", 4);

        yemelianenko = fixture.teacher("Ємельяненко О.П.", "Ємельяненко");
        pohosian = fixture.teacher("Погосян А.Г.", "Погосян");
        krysak = fixture.teacher("Крисак Л.В.", "Крисак Л.");
        Teacher mozharovska = fixture.teacher("Можаровська І.В.", "Можаровська");
        Teacher sharovarska = fixture.teacher("Шароварська Т.М.", "Шароварська");
        prokopchuk = fixture.teacher("Прокопчук О.В.", "Прокопчук");
        Teacher krentsin = fixture.teacher("Кренцін М.Д.", "Кренцін");
        nepyivoda = fixture.teacher("Непийвода М.В.", "Непийвода");
        hanza = fixture.teacher("Ганза І.П.", "Ганза");

        zu = fixture.discipline("ЗУ", "Захист України");
        bzh = fixture.discipline("БЖ", "Безпека життєдіяльності");
        Discipline english = fixture.discipline("Ін. мова", "Іноземна мова");
        Discipline culture = fixture.discipline("Культ.", "Культурологія");
        Discipline stp = fixture.discipline("СТП", "Сучасні технології проєктування");
        ndks = fixture.discipline("НДКС", "Надійність, діагностика та експлуатація комп'ютерних систем і мереж");
        opcz = fixture.discipline("ОПЦЗ", "Охорона праці та цивільний захист");

        room204 = fixture.room("204");
        room403 = fixture.room("403");
        Room room110 = fixture.room("110");
        room12 = fixture.room("12");
        Room room405 = fixture.room("405");
        Room room6 = fixture.room("6");

        tk1EnglishFirstSubgroup = fixture.lesson(semester, MONDAY, 1, tk1, 1, english, krysak, room110);
        fixture.lesson(semester, MONDAY, 1, tk1, 2, english, mozharovska, room12);
        for (int pair = 2; pair <= 4; pair++) {
            fixture.lesson(semester, MONDAY, pair, tk1, 0, culture, sharovarska, room405);
        }
        ki12English = fixture.lesson(semester, MONDAY, 2, ki12, 0, english, krysak, room110);
        m1English = fixture.lesson(semester, MONDAY, 3, m1, 0, english, krysak, room110);
        f3English = fixture.lesson(semester, MONDAY, 4, f3, 1, english, krysak, room110);
        ki41Stp = fixture.lesson(semester, MONDAY, 2, ki41, 0, stp, krentsin, room6);
        ki41Ndks = fixture.lesson(semester, MONDAY, 3, ki41, 0, ndks, nepyivoda, room6);
        ki42Stp = fixture.lesson(semester, MONDAY, 4, ki42, 0, stp, krentsin, room6);

        fixture.period(semester, CalendarPeriodKind.PRACTICE, "Електрорадіомонтажна практика",
                LocalDate.of(2026, 10, 19), LocalDate.of(2026, 10, 30),
                "2КІ3 – Електрорадіомонтажна практика з 19.10.26р. по 30.10.26 р.", List.of(ki23.getId()));
        fixture.period(semester, CalendarPeriodKind.STUDY_MODE, "Дистанційне навчання 4КІ",
                LocalDate.of(2026, 9, 1), LocalDate.of(2026, 10, 31),
                "Групи 4КІ з 01.09.26р. по 31.10.26 навчаються – дистанційно.", List.of(ki41.getId(), ki42.getId()));
        fixture.setting("substitution.approvalMode", "AUTO");
        // 34 навчальні дні з 01.09.2026 — №1..№34, тож 19.10 отримає №35
        fixture.publishedOrders(semester, studyDays(ScheduleFixture.SEMESTER_START, MONDAY.minusDays(1)));
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void draftAndPublicationReproduceOrder35() {
        EventProbe probe = EventProbe.listen(amqpAdmin, rabbitTemplate, RozkladEvents.ORDER_PUBLISHED,
                RozkladEvents.SCHEDULE_CHANGED);
        List<UUID> changeIds = createOrder35Changes();

        OrderDto draft = drafts.draftFor(MONDAY);

        assertThat(draft.kind()).isEqualTo(OrderKind.ORDER);
        assertThat(draft.status()).isEqualTo(OrderStatus.DRAFT);
        assertThat(draft.number()).isNull();
        assertThat(draft.title()).isEqualTo("РОЗПОРЯДЖЕННЯ");
        assertThat(draft.subtitle()).isEqualTo("По коледжу про деякі зміни в розкладі занять");
        assertThat(draft.dateLabel()).isEqualTo("На 19 жовтня 2026 р.");
        assertThat(draft.weekdayLabel() + " - " + draft.parityLabel()).isEqualTo("ПОНЕДІЛОК - ЗНАМЕННИК");
        assertThat(draft.signatoryPosition()).isEqualTo("Заступник директора з НР");
        assertThat(draft.signatoryName()).isEqualTo("Микола ПОЛІЩУК");
        assertThat(draft.notes()).containsExactly(
                "Групи 4КІ з 01.09.26р. по 31.10.26 навчаються – дистанційно.",
                "2КІ3 – Електрорадіомонтажна практика з 19.10.26р. по 30.10.26 р.");
        assertThat(draft.items()).extracting(OrderPublicationIT::printed).containsExactly(
                "1КІ2 | 2 | REPLACEMENT | Ін. мова | Крисак Л. | Відп. | Ін. мова | Прокопчук | 110",
                "1М | 3 | REPLACEMENT | Ін. мова | Крисак Л. | Відп. | Ін. мова | Прокопчук | 110",
                "1ОП2 | 4 | ADDITIONAL | ДОДАТКОВО |  |  | БЖ | Погосян | 403",
                "1ТК1 | 1-4 | BLOCK | ЗУ | Ємельяненко |  |  |  | 204",
                "1ТК1 | 1 | CANCELLATION | Ін. мова | Крисак Л. (п.) | Відп. | Пари не буде |  | ",
                "3Ф | 4 | CANCELLATION | Ін. мова | Крисак Л. (п.) | Відп. | Пари не буде |  | ",
                "4КІ1 | 2 | REPLACEMENT | СТП | Кренцін | Зв.зам. | НДКС | Непийвода | 6",
                "4КІ2 | 4 | REPLACEMENT | СТП | Кренцін | Зв.зам. | ОПЦЗ | Ганза | 6");
        assertThat(draft.roomChanges()).isEmpty();
        assertThat(drafts.draftFor(MONDAY).id()).as("refresh keeps the same draft").isEqualTo(draft.id());

        OrderDto published = publication.publish(draft.id(), "admin");

        assertThat(published.number()).isEqualTo(35);
        assertThat(published.title()).isEqualTo("РОЗПОРЯДЖЕННЯ №35");
        assertThat(published.status()).isEqualTo(OrderStatus.PUBLISHED);
        assertThat(published.publishedBy()).isEqualTo("admin");
        assertLessonsApplied(published.id(), changeIds);
        assertThat(probe.await(OrderPublished.class, event -> event.order().id().equals(published.id()), 1, WAIT))
                .singleElement().satisfies(event -> {
                    OrderPayload payload = event.order();
                    assertThat(payload.number()).isEqualTo(35);
                    assertThat(payload.semesterName()).isEqualTo("I семестр 2026/2027");
                    assertThat(payload.items()).hasSize(8);
                    assertThat(payload.notes()).hasSize(2);
                    assertThat(payload.affectedGroups()).extracting(OrderPayload.AffectedGroup::code)
                            .containsExactly("1КІ2", "1М", "1ОП2", "1ТК1", "3Ф", "4КІ1", "4КІ2");
                    assertThat(payload.affectedTeachers()).extracting(OrderPayload.AffectedTeacher::name)
                            .contains("Прокопчук О.В.", "Крисак Л.В.", "Ємельяненко О.П.", "Ганза І.П.");
                });
        assertThat(probe.await(ScheduleChanged.class, event -> event.reason() == ScheduleChangeReason.ORDER_PUBLISHED
                && event.dates().equals(List.of(MONDAY)), 1, WAIT)).singleElement()
                .satisfies(event -> assertThat(event.groupIds()).hasSize(7));

        visitorsLookOn(MONDAY);
        client.get().uri("/api/public/changes?date=2026-10-19").exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.parity").isEqualTo("DENOMINATOR")
                .jsonPath("$.studyDay").isEqualTo(true)
                .jsonPath("$.weekdayLabel").isEqualTo("Понеділок")
                .jsonPath("$.order.number").isEqualTo(35)
                // the calendar bounds cover №35's date (other published orders of the fixture may lie further out)
                .jsonPath("$.publishedFrom").value(String.class,
                        from -> assertThat(LocalDate.parse(from)).isBeforeOrEqualTo(MONDAY))
                .jsonPath("$.publishedUntil").value(String.class,
                        until -> assertThat(LocalDate.parse(until)).isAfterOrEqualTo(MONDAY))
                .jsonPath("$.groups.length()").isEqualTo(7)
                .jsonPath("$.groups[3].group.code").isEqualTo("1ТК1")
                .jsonPath("$.groups[3].items[1].subgroupNote").isEqualTo("1 підгрупа")
                .jsonPath("$.groups[3].items[1].to.discipline").isEqualTo("Пари не буде");
    }

    /**
     * The public changes page must not say «classes as usual» on a day without classes: a holiday of the
     * whole college and a date after the semester are not study days (r5-ui-real-93).
     */
    @Test
    void publicChangesTellWhetherTheDateHasClasses() {
        fixture.period(semester, CalendarPeriodKind.HOLIDAY, "День захисників", LocalDate.of(2026, 10, 14),
                LocalDate.of(2026, 10, 14), null, null);

        visitorsLookOn(MONDAY);
        client.get().uri("/api/public/changes?date=2026-10-14").exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.studyDay").isEqualTo(false)
                .jsonPath("$.parity").isNotEmpty()
                .jsonPath("$.groups.length()").isEqualTo(0);
        client.get().uri("/api/public/changes?date=2026-12-31").exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.studyDay").isEqualTo(false)
                .jsonPath("$.parity").doesNotExist();
        client.get().uri("/api/public/changes?date=2026-10-20").exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.studyDay").isEqualTo(true);
    }

    /**
     * Order №35's block 1-4 of 1ТК1 replaces every lesson of the group in its pairs: the cancelled
     * lessons carry the block (teacher views), the group sees one row per pair, refreshes keep them
     * and their teachers missed those pairs (Крисак's subgroup pair also has its own cancellation and
     * counts once).
     */
    @Test
    void blockIsTheReasonOfTheLessonsItReplacesAndTheirTeachersMissedThem() {
        List<UUID> changeIds = createOrder35Changes();
        UUID block = changeIds.getFirst();
        publication.publish(drafts.draftFor(MONDAY).id(), "admin");

        assertThat(jdbc.queryForObject("SELECT count(*) FROM change_replaced_lesson WHERE change_id = ?", Integer.class,
                block)).isEqualTo(5);
        visitorsLookOn(MONDAY);
        client.get().uri("/api/public/schedule/group/{id}?from=2026-10-19&to=2026-10-19", tk1.getId()).exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.days[0].lessons.length()").isEqualTo(4)
                .jsonPath("$.days[0].lessons[?(@.kind != 'BLOCK')]").isEmpty();
        UUID sharovarska = jdbc.queryForObject("SELECT id FROM teacher WHERE short_name = 'Шароварська Т.М.'",
                UUID.class);
        client.get().uri("/api/public/schedule/teacher/{id}?from=2026-10-19&to=2026-10-19", sharovarska).exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.days[0].lessons.length()").isEqualTo(3)
                .jsonPath("$.days[0].lessons[?(@.kind == 'CANCELLED' && @.changeId == '%s')]".formatted(block))
                .value(found -> assertThat((List<?>) found).hasSize(3));

        Map<UUID, TeacherActivity> stats = teacherActivity.activityBetween(MONDAY, MONDAY).stream()
                .collect(Collectors.toMap(TeacherActivity::teacherId, Function.identity()));
        assertThat(stats.get(sharovarska).missedPairs()).isEqualTo(3);
        assertThat(stats.get(krysak.getId()).missedPairs()).as("p1 (п.), 1КІ2, 1М and 3Ф once each").isEqualTo(4);
        assertThat(stats).doesNotContainKey(yemelianenko.getId());
    }

    /**
     * A change confirmed after №35 was published corrects №35 itself (DOMAIN §8, the college re-issues the order
     * under its number): the correction draft shows every row of the order plus the new one, publishing it keeps
     * the number, the earlier version is kept, and the event names only the new row and its group and teachers.
     */
    @Test
    void changeConfirmedAfterPublicationCorrectsTheOrderUnderItsNumber() {
        EventProbe probe = EventProbe.listen(amqpAdmin, rabbitTemplate, RozkladEvents.ORDER_PUBLISHED);
        createOrder35Changes();
        OrderDto main = publication.publish(drafts.draftFor(MONDAY).id(), "admin");
        changeCommands.create(new CreateChangeRequest(ChangeKind.ROOM_CHANGE, MONDAY, 3, null, ki41.getId(), null,
                ki41Ndks.getId(), null, null, room12.getId(), null, ReasonCode.OTHER, null, null), "admin");

        OrderDto correction = drafts.draftFor(MONDAY);

        assertThat(correction.kind()).isEqualTo(OrderKind.CORRECTION);
        assertThat(correction.status()).isEqualTo(OrderStatus.DRAFT);
        assertThat(correction.parentId()).isEqualTo(main.id());
        assertThat(correction.number()).isNull();
        assertThat(correction.title()).isEqualTo("РОЗПОРЯДЖЕННЯ №35");
        assertThat(correction.items()).extracting(OrderPublicationIT::printed)
                .as("the rows of №35 stay as printed").containsExactlyElementsOf(main.items().stream()
                        .map(OrderPublicationIT::printed).toList());
        assertThat(correction.notes()).isEqualTo(main.notes());
        assertThat(correction.roomChanges()).extracting(OrderPublicationIT::printed)
                .containsExactly("4КІ1 | 3 | ROOM_CHANGE |  |  |  |  |  | 12");
        assertThat(drafts.draftFor(MONDAY).id()).as("refresh keeps the same correction").isEqualTo(correction.id());

        OrderDto published = publication.publish(correction.id(), "dispatcher");

        assertThat(published.id()).isEqualTo(main.id());
        assertThat(published.kind()).isEqualTo(OrderKind.ORDER);
        assertThat(published.number()).isEqualTo(35);
        assertThat(published.title()).isEqualTo("РОЗПОРЯДЖЕННЯ №35");
        assertThat(published.revision()).isEqualTo(2);
        // PostgreSQL rounds to microseconds, the clock on Linux gives nanoseconds
        assertThat(published.publishedAt()).isCloseTo(main.publishedAt(), within(1, ChronoUnit.MICROS));
        assertThat(published.publishedBy()).isEqualTo("admin");
        assertThat(published.correctedBy()).isEqualTo("dispatcher");
        assertThat(published.correctedAt()).isAfterOrEqualTo(main.publishedAt());
        assertThat(published.items()).hasSize(8);
        assertThat(published.roomChanges()).extracting(OrderPublicationIT::printed)
                .containsExactly("4КІ1 | 3 | ROOM_CHANGE |  |  |  |  |  | 12");
        assertThat(orders.findById(correction.id())).as("the draft went into the order").isEmpty();
        assertThat(orders.findBySemesterIdAndNumber(semester.getId(), 36)).as("no number of its own").isEmpty();
        assertThat(revisions.findAllByOrderIdOrderByRevisionDesc(main.id())).singleElement().satisfies(earlier -> {
            assertThat(earlier.getRevision()).isEqualTo(1);
            assertThat(earlier.getItems()).hasSize(8);
            assertThat(earlier.getRoomChanges()).isEmpty();
            assertThat(earlier.getNotes()).isEqualTo(main.notes());
            assertThat(earlier.getPublishedBy()).isEqualTo("admin");
            assertThat(earlier.getReplacedBy()).isEqualTo("dispatcher");
        });
        assertThat(probe.await(OrderPublished.class, event -> event.order().id().equals(main.id())
                && event.order().corrected(), 1, WAIT)).singleElement().satisfies(event -> {
                    OrderPayload payload = event.order();
                    assertThat(payload.number()).isEqualTo(35);
                    assertThat(payload.revision()).isEqualTo(2);
                    assertThat(payload.items()).hasSize(8);
                    assertThat(payload.roomChanges()).hasSize(1);
                    assertThat(payload.correction().added()).singleElement().satisfies(row -> {
                        assertThat(row.groupCode()).isEqualTo("4КІ1");
                        assertThat(row.id()).isEqualTo(published.roomChanges().getFirst().id());
                    });
                    assertThat(payload.correction().removed()).isEmpty();
                    assertThat(payload.affectedGroups()).extracting(OrderPayload.AffectedGroup::code)
                            .containsExactly("4КІ1");
                    assertThat(payload.affectedTeachers()).extracting(OrderPayload.AffectedTeacher::name)
                            .containsExactly("Непийвода М.В.");
                });
        assertThat(drafts.draftFor(MONDAY).id()).as("nothing new: the corrected order").isEqualTo(main.id());
        assertThat(lessons.findAllByGroupIdAndDateBetweenOrderByDateAscPairNumberAsc(ki41.getId(), MONDAY, MONDAY))
                .filteredOn(lesson -> lesson.isScheduled() && lesson.getPairNumber() == 3)
                .singleElement().satisfies(lesson -> {
                    assertThat(lesson.getRoomId()).isEqualTo(room12.getId());
                    assertThat(lesson.getTeacherId()).isEqualTo(nepyivoda.getId());
                });
        // the site shows the corrected order: the order prints only group, pair and room, the site also names
        // the lesson and its old room
        visitorsLookOn(MONDAY);
        client.get().uri("/api/public/changes?date=2026-10-19").exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.order.number").isEqualTo(35)
                .jsonPath("$.order.correctedAt").isNotEmpty()
                .jsonPath("$.amendments.length()").isEqualTo(0)
                .jsonPath("$.groups[?(@.group.code == '4КІ1')].items[?(@.rowType == 'ROOM_CHANGE')].from.discipline")
                .isEqualTo(List.of("НДКС"))
                .jsonPath("$.groups[?(@.group.code == '4КІ1')].items[?(@.rowType == 'ROOM_CHANGE')].previousRoom")
                .isEqualTo(List.of("6"))
                .jsonPath("$.groups[?(@.group.code == '4КІ1')].items[?(@.rowType == 'ROOM_CHANGE')].orderNumber")
                .isEqualTo(List.of(35));
    }

    /**
     * The change confirmed after publication was cancelled again: with nothing new the draft
     * endpoint gives the published order back and the empty correction draft is dropped.
     */
    @Test
    void correctionWithoutNewChangesGivesWayToThePublishedOrder() {
        createOrder35Changes();
        OrderDto main = publication.publish(drafts.draftFor(MONDAY).id(), "admin");
        ChangeDto roomChange = changeCommands.create(new CreateChangeRequest(ChangeKind.ROOM_CHANGE, MONDAY, 3, null,
                ki41.getId(), null, ki41Ndks.getId(), null, null, room12.getId(), null, ReasonCode.OTHER, null, null),
                "admin");
        OrderDto correction = drafts.draftFor(MONDAY);
        assertThat(correction.kind()).isEqualTo(OrderKind.CORRECTION);

        changeCommands.cancel(roomChange.id(), "admin");
        OrderDto draft = drafts.draftFor(MONDAY);

        assertThat(draft.id()).isEqualTo(main.id());
        assertThat(draft.status()).isEqualTo(OrderStatus.PUBLISHED);
        assertThat(draft.revision()).isEqualTo(1);
        assertThat(orders.findById(correction.id())).isEmpty();
    }

    /**
     * Notes are printed too: the dispatcher may correct them in a correction draft. Notes as they were are no
     * correction (422), new notes are published under the same number.
     */
    @Test
    void notesOfACorrectionAreKeptAndNothingChangedIsNotPublished() {
        createOrder35Changes();
        OrderDto main = publication.publish(drafts.draftFor(MONDAY).id(), "admin");
        ChangeDto roomChange = changeCommands.create(new CreateChangeRequest(ChangeKind.ROOM_CHANGE, MONDAY, 3, null,
                ki41.getId(), null, ki41Ndks.getId(), null, null, room12.getId(), null, ReasonCode.OTHER, null, null),
                "admin");
        OrderDto correction = drafts.draftFor(MONDAY);
        correction = drafts.editNotes(correction.id(), main.notes(), correction.version());
        changeCommands.cancel(roomChange.id(), "admin");

        OrderDto kept = drafts.draftFor(MONDAY);
        assertThat(kept.id()).as("an edited correction stays").isEqualTo(correction.id());
        assertThatThrownBy(() -> publication.publish(kept.id(), "admin"))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("CORRECTION_EMPTY"));

        drafts.editNotes(kept.id(), List.of("Групи 4КІ з 01.09.26р. по 30.10.26 навчаються – дистанційно."),
                orders.findById(kept.id()).orElseThrow().getVersion());
        OrderDto published = publication.publish(kept.id(), "admin");

        assertThat(published.number()).isEqualTo(35);
        assertThat(published.revision()).isEqualTo(2);
        assertThat(published.notes()).containsExactly("Групи 4КІ з 01.09.26р. по 30.10.26 навчаються – дистанційно.");
        assertThat(published.items()).hasSize(8);
    }

    /** A change confirmed after the correction draft was built makes it stale (409), as for a first publication. */
    @Test
    void staleCorrectionIsNotPublished() {
        replaceTeacher(ki12English, prokopchuk);
        OrderDto main = publication.publish(drafts.draftFor(MONDAY).id(), "admin");
        replaceTeacher(m1English, prokopchuk);
        OrderDto correction = drafts.draftFor(MONDAY);
        ChangeDto late = cancel(f3English);

        assertThatThrownBy(() -> publication.publish(correction.id(), "admin"))
                .isInstanceOf(ConflictException.class)
                .hasMessageContaining("Чернетка застаріла");
        assertThat(changes.findById(late.id()).orElseThrow().getStatus()).isEqualTo(ChangeStatus.CONFIRMED);
        assertThat(orders.findById(main.id()).orElseThrow().getRevision()).isEqualTo(1);

        OrderDto published = publication.publish(drafts.draftFor(MONDAY).id(), "admin");
        assertThat(published.id()).isEqualTo(main.id());
        assertThat(published.items()).hasSize(3);
    }

    /**
     * A paper order imported as text has no changes behind its rows and the system never re-issues it: after it
     * new changes still go into an amendment with its own number.
     */
    @Test
    void afterAnImportedPaperOrderNewChangesGoIntoAnAmendment() {
        transaction.executeWithoutResult(status -> {
            OrderDocument paper = OrderDocument.mainOrder(semester.getId(), MONDAY, "РОЗПОРЯДЖЕННЯ №35");
            paper.markPublished(35, clock.instant(), "admin");
            paper.markImported();
            entityManager.persist(paper);
        });
        replaceTeacher(ki12English, prokopchuk);

        OrderDto amendment = drafts.draftFor(MONDAY);

        assertThat(amendment.kind()).isEqualTo(OrderKind.AMENDMENT);
        assertThat(amendment.title()).isEqualTo("ДОПОВНЕННЯ до розпорядження №35");
        assertThat(amendment.items()).hasSize(1);
        assertThat(publication.publish(amendment.id(), "admin").number()).isEqualTo(36);
    }

    /**
     * A teacher marked his own pair UNAVAILABLE after a room change of it was confirmed: he still
     * teaches it (DOMAIN H4 excludes substitutes only), so the order is published.
     */
    @Test
    void ownPairMarkedUnavailableAfterTheRoomChangeDoesNotBlockPublication() {
        ChangeDto roomChange = changeCommands.create(new CreateChangeRequest(ChangeKind.ROOM_CHANGE, MONDAY, 3, null,
                ki41.getId(), null, ki41Ndks.getId(), null, null, room12.getId(), null, ReasonCode.OTHER, null, null),
                "admin");
        fixture.preference(nepyivoda, semester, MONDAY, 3, PreferenceKind.UNAVAILABLE);

        assertThat(publication.publish(drafts.draftFor(MONDAY).id(), "admin").number()).isEqualTo(35);
        assertThat(changes.findById(roomChange.id()).orElseThrow().getStatus()).isEqualTo(ChangeStatus.APPLIED);
    }

    /**
     * Statement budget of a publication (order №35: 8 changes, 9 new lessons). The conflict check
     * reads the load items, preferences and calendar once for the whole order, not per lesson.
     */
    @Test
    void publicationReadsWithABoundedNumberOfStatements() {
        createOrder35Changes();
        UUID draftId = drafts.draftFor(MONDAY).id();

        long statements = statements(() -> publication.publish(draftId, "admin"));

        assertThat(statements).isLessThanOrEqualTo(PUBLICATION_BUDGET);
    }

    @Test
    void staleDraftIsNotPublished() {
        ChangeDto first = replaceTeacher(ki12English, prokopchuk);
        OrderDto draft = drafts.draftFor(MONDAY);
        ChangeDto second = replaceTeacher(m1English, prokopchuk);

        assertThatThrownBy(() -> publication.publish(draft.id(), "admin"))
                .isInstanceOf(ConflictException.class)
                .hasMessageContaining("Чернетка застаріла");

        OrderDocument order = orders.findById(draft.id()).orElseThrow();
        assertThat(order.getStatus()).isEqualTo(OrderStatus.DRAFT);
        assertThat(order.getNumber()).isNull();
        assertThat(changes.findAllById(List.of(first.id(), second.id())))
                .allSatisfy(change -> assertThat(change.getStatus()).isEqualTo(ChangeStatus.CONFIRMED));
        assertThat(publication.publish(drafts.draftFor(MONDAY).id(), "admin").number()).isEqualTo(35);
    }

    @Test
    void conflictFoundAtPublicationPublishesNothing() {
        ChangeDto change = replaceTeacher(ki12English, prokopchuk);
        // розклад змінили вже після підтвердження: Прокопчук тепер веде 2 пару в 1М
        Lesson clash = fixture.lesson(semester, MONDAY, 2, m1, 0, bzh, prokopchuk, room403);
        OrderDto draft = drafts.draftFor(MONDAY);

        assertThatThrownBy(() -> publication.publish(draft.id(), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .anySatisfy(found -> {
                            assertThat(found.kind()).isEqualTo(ConflictKind.TEACHER);
                            assertThat(found.lessonIds()).containsExactly(clash.getId());
                        }));

        assertThat(orders.findById(draft.id()).orElseThrow().getNumber()).isNull();
        assertThat(changes.findById(change.id()).orElseThrow().getStatus()).isEqualTo(ChangeStatus.CONFIRMED);
        assertThat(lessons.findById(ki12English.getId()).orElseThrow().isScheduled()).isTrue();
        assertThat(lessons.findAllByGroupIdAndDateBetweenOrderByDateAscPairNumberAsc(ki12.getId(), MONDAY, MONDAY))
                .noneMatch(lesson -> lesson.getOrigin() == LessonOrigin.CHANGE);
    }

    /**
     * A practice of the group was entered after the change was confirmed (directly, as the calendar
     * would now refuse it): the order would both send the group to practice and replace its pair.
     * A cancellation of the same day stays publishable, it only takes a lesson off.
     */
    @Test
    void changeOnADayTheGroupHasNoClassesIsNotPublished() {
        ChangeDto replacement = replaceTeacher(ki12English, prokopchuk);
        ChangeDto cancellation = cancel(m1English);
        fixture.period(semester, CalendarPeriodKind.PRACTICE, "Практика 1КІ2 і 1М", MONDAY, MONDAY,
                "1КІ2, 1М – практика 19.10.26", List.of(ki12.getId(), m1.getId()));
        OrderDto draft = drafts.draftFor(MONDAY);

        assertThatThrownBy(() -> publication.publish(draft.id(), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .singleElement().satisfies(found -> {
                            assertThat(found.kind()).isEqualTo(ConflictKind.GROUP);
                            assertThat(found.lessonIds()).containsExactly(ki12English.getId());
                            assertThat(found.message()).startsWith("У групи 1КІ2 19.10.2026 занять немає (Практика 1КІ2 і 1М)");
                        }));
        assertThat(orders.findById(draft.id()).orElseThrow().getNumber()).isNull();
        assertThat(changes.findAllById(List.of(replacement.id(), cancellation.id())))
                .allSatisfy(change -> assertThat(change.getStatus()).isEqualTo(ChangeStatus.CONFIRMED));

        changeCommands.cancel(replacement.id(), "admin");
        assertThat(publication.publish(drafts.draftFor(MONDAY).id(), "admin").number()).isEqualTo(35);
        assertThat(lessons.findById(m1English.getId()).orElseThrow().isScheduled()).isFalse();
    }

    /**
     * №35 gives 1КІ2's pair to Прокопчук, a correction of №35 cancels that pair (an applied change is final, the
     * pair is taken back by a new change). The substitution stays APPLIED (history) and names the cancellation
     * that undid it, both in №35, and the group sees the pair once, cancelled.
     */
    @Test
    void correctionCancellingASubstitutionIsNamedOnItAndTheGroupSeesOnePair() {
        ChangeDto replacement = replaceTeacher(ki12English, prokopchuk);
        OrderDto main = publication.publish(drafts.draftFor(MONDAY).id(), "admin");
        Lesson substituted = lessons.findAllByChangeIdIn(List.of(replacement.id())).getFirst();
        assertThatThrownBy(() -> changeCommands.cancel(replacement.id(), "admin"))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("CHANGE_ALREADY_APPLIED"));
        ChangeDto cancellation = cancel(substituted);
        OrderDto corrected = publication.publish(drafts.draftFor(MONDAY).id(), "admin");

        assertThat(corrected.id()).isEqualTo(main.id());
        assertThat(corrected.items()).extracting(OrderPublicationIT::printed).containsExactly(
                "1КІ2 | 2 | REPLACEMENT | Ін. мова | Крисак Л. | Відп. | Ін. мова | Прокопчук | 110",
                "1КІ2 | 2 | CANCELLATION | Ін. мова | Прокопчук | Відп. | Пари не буде |  | ");
        ChangeDto after = changeViews.toDto(changes.findById(replacement.id()).orElseThrow());
        assertThat(after.status()).isEqualTo(ChangeStatus.APPLIED);
        assertThat(after.supersededBy())
                .isEqualTo(new ChangeDto.Successor(cancellation.id(), ChangeKind.CANCEL, main.id()));
        assertThat(changeViews.toDto(changes.findById(cancellation.id()).orElseThrow()).supersededBy()).isNull();
        visitorsLookOn(MONDAY);
        client.get().uri("/api/public/schedule/group/{id}?from={day}&to={day}", ki12.getId(), MONDAY, MONDAY)
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.days[0].lessons.length()").isEqualTo(1)
                .jsonPath("$.days[0].lessons[0].kind").isEqualTo("CANCELLED")
                .jsonPath("$.days[0].lessons[0].teacher.shortName").isEqualTo("Прокопчук О.В.")
                .jsonPath("$.days[0].lessons[0].changeId").isEqualTo(cancellation.id().toString());
    }

    @Test
    void oneSubstituteTakesTheWholeStream() {
        UUID stream = UUID.randomUUID();
        Lesson first = fixture.streamLesson(semester, MONDAY, 5, ki41, bzh, pohosian, room204, stream);
        Lesson second = fixture.streamLesson(semester, MONDAY, 5, ki42, bzh, pohosian, room204, stream);
        List<UUID> ids = List.of(replaceTeacher(first, hanza).id(), replaceTeacher(second, hanza).id());

        OrderDto published = publication.publish(drafts.draftFor(MONDAY).id(), "admin");

        assertThat(published.number()).isEqualTo(35);
        assertThat(changes.findAllById(ids))
                .allSatisfy(change -> assertThat(change.getStatus()).isEqualTo(ChangeStatus.APPLIED));
        assertThat(lessons.findAllByDateAndStatus(MONDAY, LessonStatus.SCHEDULED))
                .filteredOn(lesson -> lesson.getPairNumber() == 5)
                .hasSize(2)
                .allSatisfy(lesson -> {
                    assertThat(lesson.getTeacherId()).isEqualTo(hanza.getId());
                    assertThat(lesson.getRoomId()).isEqualTo(room204.getId());
                    assertThat(lesson.getStreamId()).isEqualTo(stream);
                });
    }

    /**
     * Owner's rule (round 7): changes may use any pair 1–8 whatever the group's shift. 1ОП2 and 1М
     * study in the 1st shift (pairs 1–4); the order puts an extra pair on 5–6 and a block on 7–8.
     * The lessons it creates are not shift-window conflicts later either (the check a timetable
     * republication runs on lessons kept from changes).
     */
    @Test
    void pairsOutsideTheGroupsShiftArePublished() {
        assertThat(op12.getShift()).isEqualTo(1);
        assertThat(m1.getShift()).isEqualTo(1);
        List<UUID> ids = List.of(
                changeCommands.create(new CreateChangeRequest(ChangeKind.ADDITIONAL, MONDAY, 5, 6, op12.getId(), 0,
                        null, bzh.getId(), pohosian.getId(), room403.getId(), null, ReasonCode.OTHER, null, null),
                        "admin").id(),
                changeCommands.create(new CreateChangeRequest(ChangeKind.BLOCK, MONDAY, 7, 8, m1.getId(), 0, null,
                        zu.getId(), yemelianenko.getId(), room204.getId(), null, ReasonCode.OTHER, "Навчальні збори",
                        null), "admin").id());

        OrderDto draft = drafts.draftFor(MONDAY);
        assertThat(draft.items()).extracting(OrderPublicationIT::printed).containsExactly(
                "1М | 3 | AS_SCHEDULED | За розкладом |  |  |  |  | ",
                "1М | 7-8 | BLOCK | ЗУ | Ємельяненко |  |  |  | 204",
                "1ОП2 | 5-6 | ADDITIONAL | ДОДАТКОВО |  |  | БЖ | Погосян | 403");
        OrderDto published = publication.publish(draft.id(), "admin");

        assertThat(published.number()).isEqualTo(35);
        assertThat(changes.findAllById(ids))
                .allSatisfy(change -> assertThat(change.getStatus()).isEqualTo(ChangeStatus.APPLIED));
        List<Lesson> created = lessons.findAllByDateAndStatus(MONDAY, LessonStatus.SCHEDULED).stream()
                .filter(lesson -> lesson.getPairNumber() >= 5
                        && (lesson.getGroupId().equals(op12.getId()) || lesson.getGroupId().equals(m1.getId())))
                .toList();
        assertThat(created).extracting(Lesson::getPairNumber).containsExactlyInAnyOrder(5, 6, 7, 8);
        // республікація розкладу перевіряє збережені заняття змін лише на жорсткі конфлікти
        assertThat(datedConflicts.conflictsOf(created.stream().map(Lesson::getId).toList()))
                .filteredOn(ConflictDto::isHard).isEmpty();
    }

    @Test
    void twoConfirmedDecisionsForOneLessonAreNotPublished() {
        ChangeDto replacement = replaceTeacher(ki12English, prokopchuk);
        changeCommands.cancel(replacement.id(), "admin");
        ChangeDto cancellation = cancel(ki12English);
        // обійдено перевірки створення: обидва рішення про ту саму пару підтверджені
        jdbc.update("update change set status = 'CONFIRMED' where id = ?", replacement.id());
        OrderDto draft = drafts.draftFor(MONDAY);

        assertThatThrownBy(() -> publication.publish(draft.id(), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .singleElement().satisfies(found -> {
                            assertThat(found.kind()).isEqualTo(ConflictKind.GROUP);
                            assertThat(found.lessonIds()).containsExactly(ki12English.getId());
                            assertThat(found.message()).contains("два рішення");
                        }));
        assertThat(orders.findById(draft.id()).orElseThrow().getNumber()).isNull();
        assertThat(changes.findAllById(List.of(replacement.id(), cancellation.id())))
                .allSatisfy(change -> assertThat(change.getStatus()).isEqualTo(ChangeStatus.CONFIRMED));
        assertThat(lessons.findById(ki12English.getId()).orElseThrow().isScheduled()).isTrue();
    }

    /** Statements of this thread only: a scheduled job running meanwhile must not count (StatementCounter). */
    private long statements(Supplier<?> call) {
        return StatementCounter.count(call);
    }

    private List<UUID> createOrder35Changes() {
        List<UUID> ids = new ArrayList<>();
        ids.add(changeCommands.create(new CreateChangeRequest(ChangeKind.BLOCK, MONDAY, 1, 4, tk1.getId(), 0, null,
                zu.getId(), yemelianenko.getId(), room204.getId(), null, ReasonCode.OTHER, "Навчальні збори", null),
                "admin").id());
        ids.add(cancel(tk1EnglishFirstSubgroup).id());
        ids.add(replaceTeacher(ki12English, prokopchuk).id());
        ids.add(replaceTeacher(m1English, prokopchuk).id());
        ids.add(changeCommands.create(new CreateChangeRequest(ChangeKind.ADDITIONAL, MONDAY, 4, null, op12.getId(), 0,
                null, bzh.getId(), pohosian.getId(), room403.getId(), null, ReasonCode.OTHER, null, null), "admin").id());
        ids.add(cancel(f3English).id());
        ids.add(replaceDiscipline(ki41Stp, ndks, nepyivoda).id());
        ids.add(replaceDiscipline(ki42Stp, opcz, hanza).id());
        return ids;
    }

    private void assertLessonsApplied(UUID orderId, List<UUID> changeIds) {
        assertThat(changes.findAllById(changeIds)).allSatisfy(change -> {
            assertThat(change.getStatus()).isEqualTo(ChangeStatus.APPLIED);
            assertThat(change.getOrderId()).isEqualTo(orderId);
        });
        List<Lesson> ki12Day = lessons.findAllByGroupIdAndDateBetweenOrderByDateAscPairNumberAsc(ki12.getId(), MONDAY,
                MONDAY);
        assertThat(lessons.findById(ki12English.getId()).orElseThrow().isScheduled()).isFalse();
        assertThat(ki12Day).filteredOn(Lesson::isScheduled).singleElement().satisfies(lesson -> {
            assertThat(lesson.getTeacherId()).isEqualTo(prokopchuk.getId());
            assertThat(lesson.getOrigin()).isEqualTo(LessonOrigin.CHANGE);
            assertThat(lesson.getChangeId()).isIn(changeIds);
        });
        List<Lesson> tk1Day = lessons.findAllByGroupIdAndDateBetweenOrderByDateAscPairNumberAsc(tk1.getId(), MONDAY,
                MONDAY);
        assertThat(tk1Day).filteredOn(Lesson::isScheduled).hasSize(4).allSatisfy(lesson -> {
            assertThat(lesson.getOrigin()).isEqualTo(LessonOrigin.BLOCK);
            assertThat(lesson.getTeacherId()).isEqualTo(yemelianenko.getId());
            assertThat(lesson.getRoomId()).isEqualTo(room204.getId());
        });
        assertThat(lessons.findAllByGroupIdAndDateBetweenOrderByDateAscPairNumberAsc(op12.getId(), MONDAY, MONDAY))
                .singleElement().satisfies(lesson -> assertThat(lesson.getOrigin()).isEqualTo(LessonOrigin.ADDITIONAL));
        assertThat(lessons.findById(f3English.getId()).orElseThrow().isScheduled()).isFalse();
        assertThat(lessons.findAllByGroupIdAndDateBetweenOrderByDateAscPairNumberAsc(ki41.getId(), MONDAY, MONDAY))
                .filteredOn(lesson -> lesson.isScheduled() && lesson.getPairNumber() == 2)
                .singleElement().satisfies(lesson -> assertThat(lesson.getDisciplineId()).isEqualTo(ndks.getId()));
    }

    private ChangeDto replaceTeacher(Lesson lesson, Teacher substitute) {
        return changeCommands.create(new CreateChangeRequest(ChangeKind.REPLACE_TEACHER, lesson.getDate(),
                lesson.getPairNumber(), null, lesson.getGroupId(), null, lesson.getId(), null, substitute.getId(),
                null, null, ReasonCode.ABSENT, null, null), "admin");
    }

    private ChangeDto replaceDiscipline(Lesson lesson, Discipline discipline, Teacher teacher) {
        return changeCommands.create(new CreateChangeRequest(ChangeKind.REPLACE_DISCIPLINE, lesson.getDate(),
                lesson.getPairNumber(), null, lesson.getGroupId(), null, lesson.getId(), discipline.getId(),
                teacher.getId(), null, null, ReasonCode.MUTUAL, null, null), "admin");
    }

    private ChangeDto cancel(Lesson lesson) {
        return changeCommands.create(new CreateChangeRequest(ChangeKind.CANCEL, lesson.getDate(),
                lesson.getPairNumber(), null, lesson.getGroupId(), null, lesson.getId(), null, null, null, null,
                ReasonCode.ABSENT, null, null), "admin");
    }

    private static List<LocalDate> studyDays(LocalDate from, LocalDate to) {
        List<LocalDate> days = new ArrayList<>();
        for (LocalDate date = from; !date.isAfter(to); date = date.plusDays(1)) {
            if (date.getDayOfWeek().getValue() <= 5) {
                days.add(date);
            }
        }
        return days;
    }

    /** One printed row: Група | Пара | type | За розкладом | Причина | По заміні | Ауд. */
    private static String printed(OrderDto.Item item) {
        return String.join(" | ", item.groupCode(), item.pairLabel(), item.rowType().name(),
                text(item.fromDiscipline()), text(item.fromTeacher()), text(item.reasonText()),
                text(item.toDiscipline()), text(item.toTeacher()), text(item.roomText()));
    }

    private static String text(String value) {
        return value == null ? "" : value;
    }

    /**
     * Public reads go without a token here, and visitors see a week of history: the clock stops on {@code day}
     * at 10:00 in Kyiv after the order is built, so the October dates of order №35 are open (reset after each test).
     */
    private void visitorsLookOn(LocalDate day) {
        clock.stopAt(day.atTime(10, 0).atZone(ua.vtc.rozklad.core.shared.time.TimeConfig.KYIV).toInstant());
    }
}
