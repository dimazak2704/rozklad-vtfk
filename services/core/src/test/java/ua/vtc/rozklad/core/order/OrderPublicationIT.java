package ua.vtc.rozklad.core.order;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import jakarta.persistence.EntityManager;
import java.nio.charset.StandardCharsets;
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
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.contracts.AbsenceReasonCategory;
import ua.vtc.rozklad.contracts.AbsenceSource;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.OrderKind;
import ua.vtc.rozklad.contracts.OrderStatus;
import ua.vtc.rozklad.contracts.events.OrderPayload;
import ua.vtc.rozklad.contracts.events.OrderPublished;
import ua.vtc.rozklad.contracts.events.RozkladEvents;
import ua.vtc.rozklad.contracts.events.ScheduleChangeReason;
import ua.vtc.rozklad.contracts.events.ScheduleChanged;
import ua.vtc.rozklad.core.accounting.AccountingQueries;
import ua.vtc.rozklad.core.accounting.TeacherActivity;
import ua.vtc.rozklad.core.accounting.TeacherActivityProvider;
import ua.vtc.rozklad.core.calendar.CalendarPeriodKind;
import ua.vtc.rozklad.core.calendar.Semester;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.Room;
import ua.vtc.rozklad.core.catalog.RoomRef;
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
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceRequests;
import ua.vtc.rozklad.core.substitution.internal.absence.AbsenceService;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeCommands;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeDto;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeViews;
import ua.vtc.rozklad.core.substitution.internal.change.CreateChangeRequest;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonConflictChecker;
import ua.vtc.rozklad.core.timetable.LessonOrigin;
import ua.vtc.rozklad.core.timetable.LessonRepository;
import ua.vtc.rozklad.core.timetable.LessonStatus;
import ua.vtc.rozklad.core.timetable.LessonView;
import ua.vtc.rozklad.core.timetable.LessonViewKind;
import ua.vtc.rozklad.core.timetable.ScheduleOwnerType;
import ua.vtc.rozklad.core.timetable.ScheduleQueries;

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
    private AbsenceService absences;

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
    private WebApplicationContext context;

    @Autowired
    private TestClock clock;

    @Autowired
    private TeacherActivityProvider teacherActivity;

    @Autowired
    private AccountingQueries accounting;

    @Autowired
    private LessonConflictChecker datedConflicts;

    @Autowired
    private ScheduleQueries schedules;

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
    private Lesson tk1EnglishSecondSubgroup;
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
    private Room room110;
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
        room110 = fixture.room("110");
        room12 = fixture.room("12");
        Room room405 = fixture.room("405");
        Room room6 = fixture.room("6");

        tk1EnglishFirstSubgroup = fixture.lesson(semester, MONDAY, 1, tk1, 1, english, krysak, room110);
        tk1EnglishSecondSubgroup = fixture.lesson(semester, MONDAY, 1, tk1, 2, english, mozharovska, room12);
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
                .jsonPath("$.days[0].lessons[*].endsAt")
                .isEqualTo(List.of("09:30", "10:40", "12:00", "13:10"))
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
    void changeConfirmedAfterPublicationCorrectsTheOrderUnderItsNumber() throws Exception {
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
        // the archive marks the corrected order without opening it
        ApiTestSupport.mockMvc(context)
                .perform(get("/api/admin/orders").param("from", "2026-10-19").param("to", "2026-10-19")
                        .with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].number").value(35))
                .andExpect(jsonPath("$.items[0].correctedAt").isNotEmpty());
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
     * The order prints only group, pair and room of a room change, so the event names the teachers of the lessons
     * ({@code lessonTeacher}): that is how notification finds the row of an affected teacher. The document, the
     * archive and the REST rows stay without a teacher.
     */
    @Test
    void roomChangeRowsNameTheTeachersOfTheirLessonsInTheEventOnly() {
        EventProbe probe = EventProbe.listen(amqpAdmin, rabbitTemplate, RozkladEvents.ORDER_PUBLISHED);
        changeRoom(ki41Ndks, room12);
        changeRoom(tk1EnglishFirstSubgroup, room403);

        OrderDto main = publication.publish(drafts.draftFor(MONDAY).id(), "admin");

        assertThat(main.roomChanges()).extracting(OrderPublicationIT::printed).containsExactly(
                "1ТК1 | 1 | ROOM_CHANGE |  |  |  |  |  | 403",
                "4КІ1 | 3 | ROOM_CHANGE |  |  |  |  |  | 12");
        assertThat(probe.await(OrderPublished.class, event -> event.order().id().equals(main.id()), 1, WAIT))
                .singleElement().satisfies(event -> {
                    assertThat(event.order().roomChanges()).extracting(OrderPayload.Item::groupCode,
                                    OrderPayload.Item::lessonTeacher, OrderPayload.Item::fromTeacher,
                                    OrderPayload.Item::toTeacher)
                            .containsExactly(tuple("1ТК1", "Крисак Л.", null, null),
                                    tuple("4КІ1", "Непийвода", null, null));
                    assertThat(event.order().affectedTeachers()).extracting(OrderPayload.AffectedTeacher::name)
                            .containsExactly("Крисак Л.В.", "Непийвода М.В.");
                });

        // виправлення: друга підгрупа теж переходить, рядок стає спільним
        changeRoom(tk1EnglishSecondSubgroup, room204);
        OrderDto corrected = publication.publish(drafts.draftFor(MONDAY).id(), "admin");

        assertThat(corrected.roomChanges()).extracting(OrderPublicationIT::printed).containsExactly(
                "1ТК1 | 1 | ROOM_CHANGE |  |  |  |  |  | 403/204",
                "4КІ1 | 3 | ROOM_CHANGE |  |  |  |  |  | 12");
        assertThat(probe.await(OrderPublished.class, event -> event.order().id().equals(main.id())
                && event.order().corrected(), 1, WAIT)).singleElement().satisfies(event -> {
                    OrderPayload payload = event.order();
                    assertThat(payload.roomChanges()).extracting(OrderPayload.Item::lessonTeacher)
                            .containsExactly("Крисак Л./Можаровська", "Непийвода");
                    assertThat(payload.correction().added()).singleElement().satisfies(row -> {
                        assertThat(row.roomText()).isEqualTo("403/204");
                        assertThat(row.lessonTeacher()).isEqualTo("Крисак Л./Можаровська");
                    });
                    assertThat(payload.correction().removed()).singleElement().satisfies(row -> {
                        assertThat(row.roomText()).isEqualTo("403");
                        assertThat(row.lessonTeacher()).as("the row before had one subgroup").isEqualTo("Крисак Л.");
                    });
                });
    }

    /** The order prints no subgroup in a room change; the site must say whose room changed. */
    @Test
    void publicRoomChangeOfOneSubgroupNamesTheSubgroup() {
        changeRoom(tk1EnglishSecondSubgroup, room403);
        changeRoom(ki41Ndks, room12);

        OrderDto published = publication.publish(drafts.draftFor(MONDAY).id(), "admin");

        assertThat(published.roomChanges()).extracting(OrderPublicationIT::printed).containsExactly(
                "1ТК1 | 1 | ROOM_CHANGE |  |  |  |  |  | 403",
                "4КІ1 | 3 | ROOM_CHANGE |  |  |  |  |  | 12");
        visitorsLookOn(MONDAY);
        client.get().uri("/api/public/changes?date=2026-10-19").exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.groups[0].items[0].subgroupNote").isEqualTo("2 підгрупа")
                .jsonPath("$.groups[0].items[0].from.teacher").isEqualTo("Можаровська")
                .jsonPath("$.groups[1].items[0].subgroupNote").doesNotExist();
    }

    /** Both subgroups go to one shared room: the order prints the room once, the row is about the whole group. */
    @Test
    void publicRoomChangeOfBothSubgroupsToOneRoomNamesNoSubgroup() {
        Room gym = fixture.room("С.з.");
        jdbc.update("update room set max_parallel = 3 where id = ?", gym.getId());
        changeRoom(tk1EnglishFirstSubgroup, gym);
        changeRoom(tk1EnglishSecondSubgroup, gym);

        OrderDto published = publication.publish(drafts.draftFor(MONDAY).id(), "admin");

        assertThat(published.roomChanges()).extracting(OrderPublicationIT::printed)
                .containsExactly("1ТК1 | 1 | ROOM_CHANGE |  |  |  |  |  | С.з.");
        visitorsLookOn(MONDAY);
        client.get().uri("/api/public/changes?date=2026-10-19").exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.groups[0].items.length()").isEqualTo(1)
                .jsonPath("$.groups[0].items[0].subgroupNote").doesNotExist()
                .jsonPath("$.groups[0].items[0].from.teacher").doesNotExist()
                .jsonPath("$.groups[0].items[0].previousRoom").doesNotExist();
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
                            assertThat(found.message()).isEqualTo("1КІ2, 2 пара 19.10.2026 — Прокопчук О.В. уже має "
                                    + "2 пару: група 1М (БЖ).");
                        }));

        assertThat(orders.findById(draft.id()).orElseThrow().getNumber()).isNull();
        assertThat(changes.findById(change.id()).orElseThrow().getStatus()).isEqualTo(ChangeStatus.CONFIRMED);
        assertThat(lessons.findById(ki12English.getId()).orElseThrow().isScheduled()).isTrue();
        assertThat(lessons.findAllByGroupIdAndDateBetweenOrderByDateAscPairNumberAsc(ki12.getId(), MONDAY, MONDAY))
                .noneMatch(lesson -> lesson.getOrigin() == LessonOrigin.CHANGE);
    }

    /**
     * An order has many rows: every refusal says which one it is about (group, date, pair, teacher), so the
     * dispatcher finds the change to fix.
     */
    @Test
    void everyConflictOfAPublicationNamesItsRow() {
        replaceTeacher(ki12English, prokopchuk);
        changeRoom(ki41Ndks, room12);
        changeCommands.create(new CreateChangeRequest(ChangeKind.ADDITIONAL, MONDAY, 4, null, op12.getId(), 0,
                null, bzh.getId(), pohosian.getId(), room403.getId(), null, ReasonCode.OTHER, null, null), "admin");
        // після підтвердження: замінника зареєстровано відсутнім, аудиторію 12 і 4 пару групи 1ОП2 зайняли
        absences.report(prokopchuk.getId(), new AbsenceRequests.AbsenceData(MONDAY, MONDAY, List.of(2),
                AbsenceReasonCategory.OTHER, null), AbsenceSource.ADMIN, "admin");
        fixture.lesson(semester, MONDAY, 3, ki42, 0, opcz, hanza, room12);
        fixture.lesson(semester, MONDAY, 4, op12, 0, opcz, yemelianenko, room204);
        OrderDto draft = drafts.draftFor(MONDAY);

        assertThatThrownBy(() -> publication.publish(draft.id(), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> {
                    assertThat(conflict).hasMessage("Розпорядження не опубліковано: у розкладі є конфлікти.");
                    assertThat(conflict.getConflicts()).extracting(ConflictDto::message).containsExactlyInAnyOrder(
                            "1ОП2, 4 пара 19.10.2026, Погосян А.Г. — група 1ОП2 уже має 4 пару: ОПЦЗ.",
                            "4КІ1, 3 пара 19.10.2026, Непийвода М.В. — аудиторія 12 зайнята на 3 парі: група 4КІ2.",
                            "1КІ2, 2 пара 19.10.2026 — замінник Прокопчук О.В. відсутній.");
                });
        assertThat(orders.findById(draft.id()).orElseThrow().getNumber()).isNull();
    }

    /** The lesson of a confirmed change was taken off meanwhile: the refusal names that lesson too. */
    @Test
    void lessonTakenOffAfterTheConfirmationIsNamed() {
        replaceTeacher(ki12English, prokopchuk);
        jdbc.update("update lesson set status = 'CANCELLED' where id = ?", ki12English.getId());
        OrderDto draft = drafts.draftFor(MONDAY);

        assertThatThrownBy(() -> publication.publish(draft.id(), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .extracting(ConflictDto::message).containsExactly(
                                "1КІ2, 2 пара 19.10.2026, Крисак Л.В. — заняття вже змінене або скасоване."));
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
                            assertThat(found.message()).isEqualTo("1КІ2, 2 пара 19.10.2026, Прокопчук О.В. — у групи цього "
                                    + "дня занять немає (Практика 1КІ2 і 1М). Скасуйте зміну або змініть календар.");
                        }));
        assertThat(orders.findById(draft.id()).orElseThrow().getNumber()).isNull();
        assertThat(changes.findAllById(List.of(replacement.id(), cancellation.id())))
                .allSatisfy(change -> assertThat(change.getStatus()).isEqualTo(ChangeStatus.CONFIRMED));

        changeCommands.cancel(replacement.id(), "admin");
        assertThat(publication.publish(drafts.draftFor(MONDAY).id(), "admin").number()).isEqualTo(35);
        assertThat(lessons.findById(m1English.getId()).orElseThrow().isScheduled()).isFalse();
    }

    /** One message per change, not per pair: a block names all its pairs, a room change the lesson's own teacher. */
    @Test
    void refusalOnADayWithoutClassesNamesEveryPairAndTheTeacher() {
        changeCommands.create(new CreateChangeRequest(ChangeKind.BLOCK, MONDAY, 7, 8, m1.getId(), 0, null, zu.getId(),
                yemelianenko.getId(), room204.getId(), null, ReasonCode.OTHER, "Навчальні збори", null), "admin");
        changeRoom(ki12English, room12);
        fixture.period(semester, CalendarPeriodKind.PRACTICE, "Практика 1КІ2 і 1М", MONDAY, MONDAY,
                "1КІ2, 1М – практика 19.10.26", List.of(ki12.getId(), m1.getId()));
        OrderDto draft = drafts.draftFor(MONDAY);

        assertThatThrownBy(() -> publication.publish(draft.id(), "admin"))
                .isInstanceOfSatisfying(ConflictException.class, conflict -> assertThat(conflict.getConflicts())
                        .extracting(ConflictDto::message).containsExactlyInAnyOrder(
                                "1М, 7–8 пари 19.10.2026, Ємельяненко О.П. — у групи цього дня занять немає "
                                        + "(Практика 1КІ2 і 1М). Скасуйте зміну або змініть календар.",
                                "1КІ2, 2 пара 19.10.2026, Крисак Л.В. — у групи цього дня занять немає "
                                        + "(Практика 1КІ2 і 1М). Скасуйте зміну або змініть календар."));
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

    /**
     * A correction changes the lesson a published change created, so the lesson before it is only the previous
     * version of the order. Students compare the day with the timetable: «instead of» names the lesson by the
     * timetable, and a lesson that got its teacher and room back is an ordinary one again. The teacher who got the
     * lesson back does not see it cancelled next to itself.
     */
    @Test
    void aLessonCorrectedSeveralTimesIsShownAgainstTheTimetable() {
        Lesson corrected = published(replaceTeacher(published(replaceTeacher(ki12English, prokopchuk)), hanza));

        assertThat(day(ScheduleOwnerType.GROUP, ki12.getId())).singleElement().satisfies(view -> {
            assertThat(view.kind()).isEqualTo(LessonViewKind.SUBSTITUTED);
            assertThat(view.teacher().id()).isEqualTo(hanza.getId());
            assertThat(view.original().teacher().id()).isEqualTo(krysak.getId());
        });

        Lesson moved = published(changeRoom(corrected, room12));

        assertThat(day(ScheduleOwnerType.GROUP, ki12.getId())).singleElement().satisfies(view -> {
            assertThat(view.kind()).as("still another teacher").isEqualTo(LessonViewKind.SUBSTITUTED);
            assertThat(view.room().id()).isEqualTo(room12.getId());
            assertThat(view.original().teacher().id()).isEqualTo(krysak.getId());
            assertThat(view.original().room().id()).isEqualTo(room110.getId());
            assertThat(view.reasonText()).as("why the teacher changed, as on /changes").isEqualTo("Відп.");
        });

        visitorsLookOn(MONDAY);
        client.get().uri("/api/public/changes?date=2026-10-19").exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.groups[?(@.group.code == '1КІ2')].items.length()").isEqualTo(1)
                .jsonPath("$.groups[?(@.group.code == '1КІ2')].items[0].rowType").isEqualTo("REPLACEMENT")
                .jsonPath("$.groups[?(@.group.code == '1КІ2')].items[0].from.teacher").isEqualTo("Крисак Л.")
                .jsonPath("$.groups[?(@.group.code == '1КІ2')].items[0].to.teacher").isEqualTo("Ганза")
                .jsonPath("$.groups[?(@.group.code == '1КІ2')].items[0].reasonText").isEqualTo("Відп.")
                .jsonPath("$.groups[?(@.group.code == '1КІ2')].items[0].room").isEqualTo("12");

        Lesson returned = published(replaceTeacher(moved, krysak));

        assertThat(List.of(day(ScheduleOwnerType.GROUP, ki12.getId()), secondPair(krysak))).allSatisfy(views ->
                assertThat(views).singleElement().satisfies(view -> {
                    assertThat(view.kind()).as("only the room differs").isEqualTo(LessonViewKind.ROOM_CHANGED);
                    assertThat(view.original().room().id()).isEqualTo(room110.getId());
                    assertThat(view.reasonText()).isNull();
                }));

        ChangeDto last = changeRoom(returned, room110);
        published(last);

        assertThat(List.of(day(ScheduleOwnerType.GROUP, ki12.getId()), secondPair(krysak))).allSatisfy(views ->
                assertThat(views).singleElement().satisfies(view -> {
                    assertThat(view.kind()).as("as in the timetable").isEqualTo(LessonViewKind.REGULAR);
                    assertThat(view.original()).isNull();
                    assertThat(view.reasonText()).isNull();
                    assertThat(view.changeId()).isEqualTo(last.id());
                }));
        assertThat(secondPair(prokopchuk)).as("had the lesson in the first version").singleElement()
                .satisfies(view -> assertThat(view.kind()).isEqualTo(LessonViewKind.CANCELLED));
        client.get().uri("/api/public/changes?date=2026-10-19").exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.groups.length()").isEqualTo(0);
    }

    /**
     * A cancelled pair comes back only as an additional one: «пари не буде» and «додаткова пара» of the same lesson
     * must not stand side by side. An additional pair of another discipline leaves the cancelled one in sight.
     */
    @Test
    void aCancelledPairGivenBackIsShownOnce() {
        published(cancel(ki12English), cancel(m1English));
        additional(ki12, 2, ki12English.getDisciplineId(), krysak, room110);
        additional(m1, 3, bzh.getId(), pohosian, room204);
        publication.publish(drafts.draftFor(MONDAY).id(), "admin");

        assertThat(List.of(day(ScheduleOwnerType.GROUP, ki12.getId()), secondPair(krysak))).allSatisfy(views ->
                assertThat(views).singleElement()
                        .satisfies(view -> assertThat(view.kind()).isEqualTo(LessonViewKind.ADDITIONAL)));
        assertThat(day(ScheduleOwnerType.GROUP, m1.getId())).extracting(LessonView::kind)
                .containsExactlyInAnyOrder(LessonViewKind.CANCELLED, LessonViewKind.ADDITIONAL);
        visitorsLookOn(MONDAY);
        client.get().uri("/api/public/changes?date=2026-10-19").exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.groups[?(@.group.code == '1КІ2')].items[*].rowType").isEqualTo(List.of("ADDITIONAL"))
                .jsonPath("$.groups[?(@.group.code == '1М')].items[*].rowType")
                .isEqualTo(List.of("CANCELLATION", "ADDITIONAL"));
    }

    /**
     * Both subgroups were joined, the joined pair was cancelled and each subgroup got its own one back. A teacher has
     * only one of the two pairs in the day, and still must not see «пари не буде» of the whole group next to it.
     */
    @Test
    void aJoinedPairGivenBackToEachSubgroupIsNotCancelledInTheDayOfItsTeacher() {
        Lesson joined = published(changeCommands.create(new CreateChangeRequest(ChangeKind.MERGE_SUBGROUPS, MONDAY, 1,
                null, tk1.getId(), null, tk1EnglishSecondSubgroup.getId(), null, null, null,
                tk1EnglishFirstSubgroup.getId(), ReasonCode.ABSENT, null, null), "admin"));
        assertThat(joined.getTeacherId()).isEqualTo(krysak.getId());
        Lesson handedOver = published(replaceTeacher(joined, prokopchuk));
        assertThat(day(ScheduleOwnerType.GROUP, tk1.getId())).filteredOn(view -> view.pair() == 1).singleElement()
                .satisfies(view -> assertThat(view.mergedSubgroups()).as("still for both subgroups").isTrue());
        published(cancel(published(replaceTeacher(handedOver, krysak))));
        assertThat(firstPair(ScheduleOwnerType.TEACHER, krysak.getId())).containsExactly(LessonViewKind.CANCELLED);

        additionalInSubgroup(1, krysak, room110);
        publication.publish(drafts.draftFor(MONDAY).id(), "admin");
        assertThat(firstPair(ScheduleOwnerType.TEACHER, krysak.getId())).as("the other subgroup still has no pair")
                .containsExactlyInAnyOrder(LessonViewKind.CANCELLED, LessonViewKind.ADDITIONAL);

        additionalInSubgroup(2, prokopchuk, room204);
        publication.publish(drafts.draftFor(MONDAY).id(), "admin");
        assertThat(firstPair(ScheduleOwnerType.TEACHER, krysak.getId())).containsExactly(LessonViewKind.ADDITIONAL);
        assertThat(firstPair(ScheduleOwnerType.ROOM, room110.getId())).containsExactly(LessonViewKind.ADDITIONAL);
        assertThat(firstPair(ScheduleOwnerType.GROUP, tk1.getId()))
                .containsExactly(LessonViewKind.ADDITIONAL, LessonViewKind.ADDITIONAL);
        visitorsLookOn(MONDAY);
        client.get().uri("/api/public/changes?date=2026-10-19").exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.groups[?(@.group.code == '1ТК1')].items[*].rowType").isEqualTo(List.of("ADDITIONAL"));
    }

    /** The timetable and the list of changes agree about additional pairs of the subgroups that were joined later. */
    @Test
    void joinedAdditionalPairsTakePlaceUntilTheJoinedPairItselfIsCancelled() {
        published(cancel(published(changeCommands.create(new CreateChangeRequest(ChangeKind.MERGE_SUBGROUPS, MONDAY, 1,
                null, tk1.getId(), null, tk1EnglishSecondSubgroup.getId(), null, null, null,
                tk1EnglishFirstSubgroup.getId(), ReasonCode.ABSENT, null, null), "admin"))));
        additionalInSubgroup(1, krysak, room110);
        additionalInSubgroup(2, prokopchuk, room204);
        publication.publish(drafts.draftFor(MONDAY).id(), "admin");
        Map<Integer, UUID> additional = lessons.findAllByGroupIdAndDateBetweenOrderByDateAscPairNumberAsc(tk1.getId(),
                        MONDAY, MONDAY).stream()
                .filter(lesson -> lesson.isScheduled() && lesson.getPairNumber() == 1)
                .collect(Collectors.toMap(Lesson::getSubgroupNumber, Lesson::getId));

        Lesson joined = published(changeCommands.create(new CreateChangeRequest(ChangeKind.MERGE_SUBGROUPS, MONDAY, 1,
                null, tk1.getId(), null, additional.get(2), null, null, null, additional.get(1), ReasonCode.ABSENT, null,
                null), "admin"));

        assertThat(day(ScheduleOwnerType.GROUP, tk1.getId())).filteredOn(view -> view.pair() == 1).singleElement()
                .satisfies(view -> assertThat(view.mergedSubgroups()).isTrue());
        visitorsLookOn(MONDAY);
        assertThat(rowTypesOf("1ТК1")).contains("MERGE_SUBGROUPS").doesNotContain("CANCELLATION");

        published(cancel(joined));

        assertThat(firstPair(ScheduleOwnerType.GROUP, tk1.getId())).containsOnly(LessonViewKind.CANCELLED);
        assertThat(rowTypesOf("1ТК1")).contains("CANCELLATION").doesNotContain("MERGE_SUBGROUPS");
    }

    /** The lesson came back to its teacher but stayed in the substitute's room: only the room is news. */
    @Test
    void aLessonGivenBackInAnotherRoomIsARoomChange() {
        Lesson substituted = published(changeCommands.create(new CreateChangeRequest(ChangeKind.REPLACE_TEACHER, MONDAY,
                2, null, ki12.getId(), null, ki12English.getId(), null, prokopchuk.getId(), room12.getId(), null,
                ReasonCode.ABSENT, null, null), "admin"));
        published(replaceTeacher(substituted, krysak));

        assertThat(day(ScheduleOwnerType.GROUP, ki12.getId())).singleElement()
                .satisfies(view -> assertThat(view.kind()).isEqualTo(LessonViewKind.ROOM_CHANGED));
        visitorsLookOn(MONDAY);
        client.get().uri("/api/public/changes?date=2026-10-19").exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.groups.length()").isEqualTo(1)
                .jsonPath("$.groups[0].items.length()").isEqualTo(1)
                .jsonPath("$.groups[0].items[0].rowType").isEqualTo("ROOM_CHANGE")
                .jsonPath("$.groups[0].items[0].from.teacher").isEqualTo("Крисак Л.")
                .jsonPath("$.groups[0].items[0].to.teacher").doesNotExist()
                .jsonPath("$.groups[0].items[0].reasonText").doesNotExist()
                .jsonPath("$.groups[0].items[0].room").isEqualTo("12")
                .jsonPath("$.groups[0].items[0].previousRoom").isEqualTo("110");
    }

    /** The order added the pair: no reader knows it from the timetable in another room. */
    @Test
    void anotherRoomOfAnAdditionalPairKeepsItAdditional() {
        published(changeRoom(published(additional(op12, 2, bzh.getId(), pohosian, room403)), room12));

        assertThat(day(ScheduleOwnerType.GROUP, op12.getId())).singleElement().satisfies(view -> {
            assertThat(view.kind()).isEqualTo(LessonViewKind.ADDITIONAL);
            assertThat(view.room().id()).isEqualTo(room12.getId());
            assertThat(view.original()).isNull();
        });
        visitorsLookOn(MONDAY);
        client.get().uri("/api/public/changes?date=2026-10-19").exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.groups[0].items[*].rowType").isEqualTo(List.of("ADDITIONAL"))
                .jsonPath("$.groups[0].items[*].room").isEqualTo(List.of("12"));
    }

    /** The lesson the order cancelled in the pair of the block stays hidden under it, whatever room the block has. */
    @Test
    void anotherRoomOfAPairOfABlockKeepsTheBlock() {
        ChangeDto block = changeCommands.create(new CreateChangeRequest(ChangeKind.BLOCK, MONDAY, 3, 3, m1.getId(), 0,
                null, zu.getId(), yemelianenko.getId(), room204.getId(), null, ReasonCode.OTHER, null, null), "admin");
        Lesson training = published(block, cancel(m1English));
        published(changeRoom(training, room403));

        assertThat(day(ScheduleOwnerType.GROUP, m1.getId())).singleElement().satisfies(view -> {
            assertThat(view.kind()).isEqualTo(LessonViewKind.BLOCK);
            assertThat(view.room().id()).isEqualTo(room403.getId());
        });
    }

    /**
     * №35 gives pair 2 to Прокопчук, the correction puts a block over pairs 1–3: the order prints both steps, the site
     * only the block, as in the schedule, and the substitute sees that a correction changed his pair.
     */
    @Test
    void aSubstitutionUnderABlockOfTheCorrectionIsNotAnnounced() {
        ChangeDto cover = replaceTeacher(ki12English, prokopchuk);
        published(changeRoom(published(cover), room12));
        ChangeDto block = changeCommands.create(new CreateChangeRequest(ChangeKind.BLOCK, MONDAY, 1, 3, ki12.getId(),
                0, null, zu.getId(), yemelianenko.getId(), room204.getId(), null, ReasonCode.OTHER, null, null), "admin");
        OrderDto corrected = publication.publish(drafts.draftFor(MONDAY).id(), "admin");

        assertThat(corrected.items()).extracting(OrderPublicationIT::printed).containsExactly(
                "1КІ2 | 1-3 | BLOCK | ЗУ | Ємельяненко |  |  |  | 204",
                "1КІ2 | 2 | REPLACEMENT | Ін. мова | Крисак Л. | Відп. | Ін. мова | Прокопчук | 110");
        assertThat(day(ScheduleOwnerType.GROUP, ki12.getId())).extracting(LessonView::kind)
                .containsOnly(LessonViewKind.BLOCK);
        assertThat(changeViews.toDto(changes.findById(cover.id()).orElseThrow()).supersededBy())
                .isEqualTo(new ChangeDto.Successor(block.id(), ChangeKind.BLOCK, corrected.id()));
        assertThat(changeViews.toDto(changes.findById(block.id()).orElseThrow()).supersededBy()).isNull();
        visitorsLookOn(MONDAY);
        client.get().uri("/api/public/changes?date=2026-10-19").exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.groups[0].items[*].rowType").isEqualTo(List.of("BLOCK"))
                .jsonPath("$.groups[0].items[*].pairLabel").isEqualTo(List.of("1-3"));
    }

    /**
     * Hours when a block of a correction takes over the pair of an earlier substitution: only the lesson that stands
     * counts, for the block's discipline; nobody but the absent teacher has a missed pair and nobody a substitution.
     */
    @Test
    void aBlockOverASubstitutionCountsThePairOnceForItsOwnDiscipline() {
        UUID english = ki12English.getDisciplineId();
        fixture.load(semester, ki12, entityManager.find(Discipline.class, english), 40, krysak);
        fixture.load(semester, ki12, bzh, 40, pohosian);
        fixture.load(semester, ki12, zu, 40, yemelianenko);
        assertThat(forecast(ki12)).containsExactlyInAnyOrderEntriesOf(Map.of(english, 2, bzh.getId(), 0, zu.getId(), 0));

        published(replaceDiscipline(ki12English, bzh, pohosian));
        assertThat(forecast(ki12)).containsExactlyInAnyOrderEntriesOf(Map.of(english, 0, bzh.getId(), 2, zu.getId(), 0));
        assertThat(activity().get(pohosian.getId())).isEqualTo(new TeacherActivity(pohosian.getId(), 1, 1, 0));

        published(changeCommands.create(new CreateChangeRequest(ChangeKind.BLOCK, MONDAY, 1, 3, ki12.getId(),
                0, null, zu.getId(), yemelianenko.getId(), room204.getId(), null, ReasonCode.OTHER, null, null), "admin"));
        assertThat(forecast(ki12)).containsExactlyInAnyOrderEntriesOf(Map.of(english, 0, bzh.getId(), 0, zu.getId(), 6));
        assertThat(activity()).containsExactlyInAnyOrderEntriesOf(
                Map.of(krysak.getId(), new TeacherActivity(krysak.getId(), 0, 0, 1)));
    }

    private Map<UUID, Integer> forecast(StudentGroup group) {
        return accounting.progressOfGroup(semester.getId(), group.getId()).entrySet().stream()
                .collect(Collectors.toMap(Map.Entry::getKey, entry -> entry.getValue().forecast()));
    }

    private Map<UUID, TeacherActivity> activity() {
        return teacherActivity.activityBetween(MONDAY, MONDAY).stream()
                .collect(Collectors.toMap(TeacherActivity::teacherId, Function.identity()));
    }

    /** «Мої заміни» name the room to go to; the decision keeps its own room for the journal and the order. */
    @Test
    void aSubstitutionNamesTheRoomOfTheLastRoomChangeAfterIt() {
        ChangeDto cover = replaceTeacher(ki12English, prokopchuk);
        Lesson covered = published(cover);
        assertThat(changeViews.toDto(changes.findById(cover.id()).orElseThrow()).currentRoom()).isNull();
        ChangeDto firstRoom = changeRoom(covered, room12);
        Lesson moved = published(firstRoom);
        ChangeDto lastRoom = changeRoom(moved, room204);

        assertThat(changeViews.toDto(changes.findById(cover.id()).orElseThrow()).currentRoom())
                .as("the second room is not published yet").extracting(RoomRef::name).isEqualTo("12");

        Lesson last = published(lastRoom);

        assertThat(changeViews.toDtos(changes.findAllById(List.of(cover.id(), firstRoom.id(), lastRoom.id()))))
                .extracting(ChangeDto::id, change -> change.currentRoom() == null ? null : change.currentRoom().name())
                .containsExactlyInAnyOrder(tuple(cover.id(), "204"), tuple(firstRoom.id(), "204"),
                        tuple(lastRoom.id(), null));
        assertThat(changeViews.toDto(changes.findById(cover.id()).orElseThrow())).satisfies(change -> {
            assertThat(change.supersededBy()).as("he still has the pair").isNull();
            assertThat(change.replacement().room()).isEqualTo(cover.replacement().room());
        });

        ChangeDto other = replaceTeacher(last, hanza);
        published(other);

        assertThat(changeViews.toDto(changes.findById(cover.id()).orElseThrow()).supersededBy().changeId())
                .isEqualTo(other.id());
    }

    /** One pair of a block in another room says nothing about the other pairs; all of them there is the new room. */
    @Test
    void aBlockNamesAnotherRoomOnlyWhenAllItsPairsWentThere() {
        ChangeDto block = changeCommands.create(new CreateChangeRequest(ChangeKind.BLOCK, MONDAY, 2, 3, m1.getId(), 0,
                null, zu.getId(), yemelianenko.getId(), room204.getId(), null, ReasonCode.OTHER, null, null), "admin");
        published(block);
        List<Lesson> pairs = lessons.findAllByChangeIdIn(List.of(block.id()));
        assertThat(pairs).hasSize(2);
        Lesson first = published(changeRoom(pairs.getFirst(), room403));

        assertThat(changeViews.toDto(changes.findById(block.id()).orElseThrow()).currentRoom()).isNull();

        published(changeRoom(pairs.getLast(), room12));
        assertThat(changeViews.toDto(changes.findById(block.id()).orElseThrow()).currentRoom())
                .as("the pairs are in different rooms").isNull();

        published(changeRoom(first, room12));
        assertThat(changeViews.toDto(changes.findById(block.id()).orElseThrow()).currentRoom())
                .extracting(RoomRef::name).isEqualTo("12");
    }

    /** The followers of a list are read together: more corrected pairs cost no more statements. */
    @Test
    void whatFollowedTheChangesIsReadOnceForTheList() {
        List<UUID> covers = new ArrayList<>();
        ChangeDto first = replaceTeacher(ki12English, prokopchuk);
        ChangeDto second = replaceTeacher(m1English, prokopchuk);
        covers.add(first.id());
        covers.add(second.id());
        publication.publish(drafts.draftFor(MONDAY).id(), "admin");
        for (ChangeDto cover : List.of(first, second)) {
            changeCommands.create(new CreateChangeRequest(ChangeKind.BLOCK, MONDAY, cover.pairFrom(), cover.pairTo(),
                    cover.group().id(), 0, null, zu.getId(), yemelianenko.getId(), room204.getId(), null,
                    ReasonCode.OTHER, null, null), "admin");
        }
        publication.publish(drafts.draftFor(MONDAY).id(), "admin");
        long one = statements(() -> changeViews.toDtos(changes.findAllById(covers.subList(0, 1))));

        assertThat(statements(() -> changeViews.toDtos(changes.findAllById(covers)))).isEqualTo(one);
        assertThat(changeViews.toDtos(changes.findAllById(covers))).extracting(change -> change.supersededBy().kind())
                .containsOnly(ChangeKind.BLOCK);
    }

    @Test
    void aPairCancelledAgainAfterItWasGivenBackIsOneCancelledPair() {
        published(cancel(ki12English));
        Lesson back = published(additional(ki12, 2, ki12English.getDisciplineId(), krysak, room110));
        ChangeDto last = cancel(back);
        published(last);

        assertThat(List.of(day(ScheduleOwnerType.GROUP, ki12.getId()), secondPair(krysak))).allSatisfy(views ->
                assertThat(views).singleElement().satisfies(view -> {
                    assertThat(view.kind()).isEqualTo(LessonViewKind.CANCELLED);
                    assertThat(view.changeId()).as("the last decision").isEqualTo(last.id());
                }));
        visitorsLookOn(MONDAY);
        client.get().uri("/api/public/changes?date=2026-10-19").exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.groups[0].items[*].rowType").isEqualTo(List.of("CANCELLATION"));
    }

    /** The substitute's lessons are not in the day of the absent teacher, his own two versions are. */
    @Test
    void theTeacherWhoLostThePairTwiceSeesItCancelledOnce() {
        Lesson returned = published(replaceTeacher(published(replaceTeacher(ki12English, prokopchuk)), krysak));
        ChangeDto last = replaceTeacher(returned, hanza);
        published(last);

        assertThat(secondPair(krysak)).singleElement().satisfies(view -> {
            assertThat(view.kind()).isEqualTo(LessonViewKind.CANCELLED);
            assertThat(view.changeId()).isEqualTo(last.id());
        });
    }

    /**
     * Pair 3 moved to pair 2, then only its room changed: the site still says where the pair came from and why, and
     * pair 3 is not announced as a loss of its own. When the moved pair is cancelled, pair 2 has one row.
     */
    @Test
    void aMovedPairChangedAgainIsStillOnePair() {
        Lesson moved = published(changeCommands.create(new CreateChangeRequest(ChangeKind.SWAP, MONDAY, 2, null,
                ki41.getId(), null, ki41Stp.getId(), null, null, null, ki41Ndks.getId(), ReasonCode.ABSENT, null,
                null), "admin"));
        Lesson inAnotherRoom = published(changeRoom(moved, room12));

        assertThat(List.of(day(ScheduleOwnerType.GROUP, ki41.getId()), day(ScheduleOwnerType.TEACHER,
                nepyivoda.getId()))).allSatisfy(views -> assertThat(views).singleElement().satisfies(view -> {
                    assertThat(view.kind()).isEqualTo(LessonViewKind.MOVED);
                    assertThat(view.pair()).isEqualTo(2);
                    assertThat(view.room().id()).isEqualTo(room12.getId());
                    assertThat(view.original().pair()).isEqualTo(3);
                    assertThat(view.original().discipline().id()).isEqualTo(ki41Stp.getDisciplineId());
                    assertThat(view.reasonText()).isEqualTo("Відп.");
                }));
        visitorsLookOn(MONDAY);
        client.get().uri("/api/public/changes?date=2026-10-19").exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.groups[0].items[*].pairLabel").isEqualTo(List.of("2", "3"))
                .jsonPath("$.groups[0].items[*].rowType").isEqualTo(List.of("REPLACEMENT", "CANCELLATION"))
                .jsonPath("$.groups[0].items[0].from.discipline").isEqualTo("СТП")
                .jsonPath("$.groups[0].items[0].to.discipline").isEqualTo("НДКС")
                .jsonPath("$.groups[0].items[0].reasonText").isEqualTo("Відп.")
                .jsonPath("$.groups[0].items[0].room").isEqualTo("12");

        clock.reset();
        published(cancel(inAnotherRoom));

        assertThat(day(ScheduleOwnerType.GROUP, ki41.getId())).extracting(LessonView::pair, LessonView::kind)
                .containsExactly(tuple(2, LessonViewKind.CANCELLED), tuple(3, LessonViewKind.CANCELLED));
        visitorsLookOn(MONDAY);
        client.get().uri("/api/public/changes?date=2026-10-19").exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.groups[0].items[*].pairLabel").isEqualTo(List.of("2", "3"))
                .jsonPath("$.groups[0].items[*].rowType").isEqualTo(List.of("CANCELLATION", "CANCELLATION"))
                .jsonPath("$.groups[0].items[*].from.discipline").isEqualTo(List.of("СТП", "НДКС"));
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
                            assertThat(found.message()).isEqualTo("1КІ2, 2 пара 19.10.2026, Крисак Л.В. — "
                                    + "підтверджено два рішення. Скасуйте одне з них.");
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

    private ChangeDto changeRoom(Lesson lesson, Room room) {
        return changeCommands.create(new CreateChangeRequest(ChangeKind.ROOM_CHANGE, lesson.getDate(),
                lesson.getPairNumber(), null, lesson.getGroupId(), null, lesson.getId(), null, null, room.getId(),
                null, ReasonCode.OTHER, null, null), "admin");
    }

    private ChangeDto additional(StudentGroup group, int pair, UUID disciplineId, Teacher teacher, Room room) {
        return changeCommands.create(new CreateChangeRequest(ChangeKind.ADDITIONAL, MONDAY, pair, null,
                group.getId(), 0, null, disciplineId, teacher.getId(), room.getId(), null, ReasonCode.OTHER, null,
                null), "admin");
    }

    private void additionalInSubgroup(int subgroup, Teacher teacher, Room room) {
        changeCommands.create(new CreateChangeRequest(ChangeKind.ADDITIONAL, MONDAY, 1, null, tk1.getId(), subgroup,
                null, tk1EnglishFirstSubgroup.getDisciplineId(), teacher.getId(), room.getId(), null, ReasonCode.OTHER,
                null, null), "admin");
    }

    private List<LessonViewKind> firstPair(ScheduleOwnerType type, UUID ownerId) {
        return day(type, ownerId).stream().filter(view -> view.pair() == 1).map(LessonView::kind).toList();
    }

    /** Publishes the day's order (or its next correction) and returns the lesson the first change created. */
    private Lesson published(ChangeDto... made) {
        publication.publish(drafts.draftFor(MONDAY).id(), "admin");
        return lessons.findAllByChangeIdIn(List.of(made[0].id())).stream().findFirst().orElse(null);
    }

    private List<LessonView> day(ScheduleOwnerType type, UUID ownerId) {
        return schedules.schedule(type, ownerId, MONDAY, MONDAY).days().getFirst().lessons();
    }

    private List<LessonView> secondPair(Teacher teacher) {
        return day(ScheduleOwnerType.TEACHER, teacher.getId()).stream().filter(view -> view.pair() == 2).toList();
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
    /** What the public list prints for the first pair of the group on Monday. */
    private List<String> rowTypesOf(String groupCode) {
        byte[] body = client.get().uri("/api/public/changes?date=2026-10-19").exchange().expectStatus().isOk()
                .expectBody().returnResult().getResponseBody();
        return JsonPath.read(new String(body, StandardCharsets.UTF_8),
                "$.groups[?(@.group.code == '" + groupCode + "')].items[*].rowType");
    }

    private void visitorsLookOn(LocalDate day) {
        clock.stopAt(day.atTime(10, 0).atZone(ua.vtc.rozklad.core.shared.time.TimeConfig.KYIV).toInstant());
    }
}
