package ua.vtc.rozklad.notification.events;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.core.AmqpAdmin;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.MessageProperties;
import org.springframework.amqp.rabbit.config.SimpleRabbitListenerContainerFactory;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import ua.vtc.rozklad.contracts.AbsenceSource;
import ua.vtc.rozklad.contracts.GenerationStatus;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.contracts.events.AbsenceCancelled;
import ua.vtc.rozklad.contracts.events.AbsenceReported;
import ua.vtc.rozklad.contracts.events.EventEnvelope;
import ua.vtc.rozklad.contracts.events.GenerationCompleted;
import ua.vtc.rozklad.contracts.events.RozkladEvent;
import ua.vtc.rozklad.contracts.events.RozkladEvents;
import ua.vtc.rozklad.contracts.events.ScheduleChangeReason;
import ua.vtc.rozklad.contracts.events.ScheduleChanged;
import ua.vtc.rozklad.contracts.events.TeacherAccessRevoked;
import ua.vtc.rozklad.notification.binding.BindingTarget;
import ua.vtc.rozklad.notification.bot.BotTexts;
import ua.vtc.rozklad.notification.config.RequestIdMessages;
import ua.vtc.rozklad.notification.support.CoreFixtures;
import ua.vtc.rozklad.notification.support.IntegrationTest;

/** Events through the real exchange and queue {@code notification.q.events}. */
class EventsConsumerIT extends IntegrationTest {

    private static final Duration WAIT = Duration.ofSeconds(15);

    @Autowired
    private RabbitTemplate rabbit;
    @Autowired
    private AmqpAdmin amqpAdmin;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private SimpleRabbitListenerContainerFactory rabbitListenerContainerFactory;

    @BeforeEach
    void admins() {
        owner();
    }

    @Test
    void absenceIsAnnouncedOnceEvenWhenDeliveredTwice() {
        AbsenceReported absence = new AbsenceReported(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(),
                CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.", LocalDate.of(2026, 10, 19), LocalDate.of(2026, 10, 19),
                List.of(1, 2), AbsenceSource.BOT);
        publish(absence);
        publish(absence);

        await(WAIT, () -> processed(absence.eventId()));
        await(WAIT, () -> queuedFor(OWNER_CHAT) == 1);
        worker.drain();
        assertThat(telegram.sentTo(OWNER_CHAT)).singleElement().satisfies(sent -> assertThat(sent.text())
                .isEqualTo("🤒 <b>Відсутність викладача</b>\nКренцін М.Д. — понеділок, 19 жовтня (пари 1, 2)\n"
                        + "Джерело: Telegram-бот\nПідберіть заміни."));
    }

    @Test
    void anAbsenceWithoutLessonsAsksForNoSubstitutions() {
        LocalDate day = LocalDate.of(2026, 10, 19);
        publish(new AbsenceReported(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(),
                CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.", day, day, null, AbsenceSource.WEB, null, 0));

        await(WAIT, () -> queuedFor(OWNER_CHAT) == 1);
        worker.drain();
        assertThat(telegram.sentTo(OWNER_CHAT)).singleElement().satisfies(sent -> assertThat(sent.text())
                .isEqualTo("🤒 <b>Відсутність викладача</b>\nКренцін М.Д. — понеділок, 19 жовтня (увесь день)\n"
                        + "Джерело: кабінет викладача\n"
                        + "За розкладом у цей час пар у викладача немає, заміни поки не потрібні."));
    }

    @Test
    void anAbsenceTheTeacherWithdrewIsAnnouncedButTheDispatchersOwnIsNot() {
        LocalDate day = LocalDate.of(2026, 10, 19);
        AbsenceCancelled byAdmin = new AbsenceCancelled(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(),
                CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.", day, day, null, AbsenceSource.ADMIN);
        AbsenceCancelled byTeacher = new AbsenceCancelled(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(),
                CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.", day, day, List.of(1, 2), AbsenceSource.WEB);
        publish(byAdmin);
        await(WAIT, () -> processed(byAdmin.eventId()));
        assertThat(queuedFor(OWNER_CHAT)).isZero();

        publish(byTeacher);
        await(WAIT, () -> queuedFor(OWNER_CHAT) == 1);
        worker.drain();
        assertThat(telegram.sentTo(OWNER_CHAT)).singleElement().satisfies(sent -> assertThat(sent.text())
                .isEqualTo("↩️ <b>Відсутність скасовано</b>\nКренцін М.Д. — понеділок, 19 жовтня (пари 1, 2)\n"
                        + "Скасовано через: кабінет викладача\n"
                        + "Якщо для цієї відсутності вже були зміни, яких ще немає в опублікованому розпорядженні, "
                        + "їх скасовано автоматично.\nЯкщо якісь зміни вже були в опублікованому розпорядженні, вони лишилися: "
                        + "перевірте їх на сторінці «Заміни» й за потреби змініть рішення."));

        // без імені викладача (поле необов'язкове) — нейтральне «Викладач», а не null
        AbsenceCancelled unnamed = new AbsenceCancelled(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(),
                CoreFixtures.TEACHER_KRENTSIN, null, day, day, null, AbsenceSource.WEB);
        publish(unnamed);
        await(WAIT, () -> queuedFor(OWNER_CHAT) == 2);
        worker.drain();
        assertThat(telegram.sentTo(OWNER_CHAT)).last().satisfies(sent -> assertThat(sent.text())
                .startsWith("↩️ <b>Відсутність скасовано</b>\nВикладач — понеділок, 19 жовтня (увесь день)\n")
                .doesNotContain("null"));
    }

    @Test
    void scheduleChangedDropsCachedSchedules() {
        subscriber(OWNER_CHAT, CoreFixtures.GROUP_4KI1, "4КІ1");
        say(OWNER_CHAT, "📅 Сьогодні");
        say(OWNER_CHAT, "📅 Сьогодні");
        assertThat(core.scheduleCalls()).isEqualTo(1);

        ScheduleChanged changed = new ScheduleChanged(EventEnvelope.create(Clock.systemUTC()),
                List.of(LocalDate.of(2026, 10, 19)), List.of(CoreFixtures.GROUP_4KI1), List.of(),
                ScheduleChangeReason.ORDER_PUBLISHED);
        publish(changed);
        await(WAIT, () -> processed(changed.eventId()));

        say(OWNER_CHAT, "📅 Сьогодні");
        assertThat(core.scheduleCalls()).isEqualTo(2);
    }

    /** The chat is bound to the teacher, not to the account, so a revoked account alone would leave it working. */
    @Test
    void aRevokedAccessUnlinksTheTeachersTelegramAndHisUnusedCode() {
        teacherChat(8201, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.");
        teacherChat(8202, CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.");
        subscriber(8201, CoreFixtures.GROUP_4KI1, "4КІ1");
        String unused = issue(BindingTarget.teacher(CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В."));
        String colleagues = issue(BindingTarget.teacher(CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д."));
        TeacherAccessRevoked revoked = new TeacherAccessRevoked(EventEnvelope.create(Clock.systemUTC()),
                CoreFixtures.TEACHER_NEPYIVODA);

        publish(revoked);
        publish(revoked);
        await(WAIT, () -> processed(revoked.eventId()));

        assertThat(bindings.teacherChat(CoreFixtures.TEACHER_NEPYIVODA)).isEmpty();
        assertThat(bindings.teacherChat(CoreFixtures.TEACHER_KRENTSIN)).as("a colleague keeps his chat").isPresent();
        teacherMenu.awaitIdle(WAIT);
        assertThat(telegram.sentTo(8201)).as("told once, with the keyboard of an ordinary user").singleElement()
                .satisfies(told -> {
                    assertThat(told.text()).startsWith("Telegram відв’язано від кабінету викладача")
                            .endsWith("Якщо це помилка, зверніться до навчальної частини.");
                    assertThat(told.markup()).isEqualTo(BotTexts.mainMenu(false));
                });
        assertThat(telegram.sentTo(8202)).isEmpty();
        say(8201, "🤒 Відсутність");
        assertThat(telegram.lastSentTo(8201).text()).isEqualTo(BotTexts.TEACHERS_ONLY);
        say(8201, "/start " + unused);
        assertThat(bindings.teacherChat(CoreFixtures.TEACHER_NEPYIVODA)).as("the unused code is gone").isEmpty();
        assertThat(codes.exists(colleagues)).isTrue();
    }

    @Test
    void generationResultIsSummarisedForAdmins() {
        GenerationCompleted completed = new GenerationCompleted(EventEnvelope.create(Clock.systemUTC()),
                UUID.randomUUID(), GenerationStatus.SOLVED, 0, -35, List.of(),
                List.of(new GenerationCompleted.ConstraintScore("Вікна в групи", 3, "0hard/-30soft"),
                        new GenerationCompleted.ConstraintScore("Пізні пари", 1, "0hard/-5soft"),
                        // «Не враховувати»: a zero-weight rule is listed with its matches and a zero score
                        new GenerationCompleted.ConstraintScore("4-та пара зміни", 212, "0hard/0soft")), null);
        publish(completed);
        await(WAIT, () -> queuedFor(OWNER_CHAT) == 1);
        worker.drain();
        assertThat(telegram.lastSentTo(OWNER_CHAT).text()).startsWith("🧩 <b>Генерацію розкладу завершено</b>")
                .contains("Жорсткі порушення: 0 · штраф м’яких обмежень: 35")
                .contains("Найбільше порушень:\n• Вікна в групи — 3\n• Пізні пари — 1")
                .contains("Результат уже збережено як чернетку")
                .doesNotContain("4-та пара зміни", "застосуйте");
    }

    @Test
    void aStoppedRunThatKeptItsBestTimetableIsNotReportedAsCancelled() {
        // «Зупинити» на запущеній задачі: scheduler повертає CANCELLED із розкладом, core зберігає чернетку
        GenerationCompleted stopped = new GenerationCompleted(EventEnvelope.create(Clock.systemUTC()),
                UUID.randomUUID(), GenerationStatus.CANCELLED, 0, -120,
                List.of(new GenerationCompleted.Assignment("u-1", 1, 2, Parity.BOTH, null)), List.of(), null);
        publish(stopped);
        await(WAIT, () -> queuedFor(OWNER_CHAT) == 1);
        worker.drain();
        assertThat(telegram.lastSentTo(OWNER_CHAT).text()).startsWith("⏹ <b>Генерацію розкладу зупинено</b>")
                .contains("збережено як чернетку (жорсткі порушення: 0)");
    }

    @Test
    void listenersRunWithTheRequestIdOfTheMessage() {
        // перша порада — MDC (RequestIdMessages), за нею retry з application.yml
        assertThat(rabbitListenerContainerFactory.getAdviceChain()).hasSize(2);
        assertThat(rabbitListenerContainerFactory.getAdviceChain()[0].getClass().getName())
                .startsWith(RequestIdMessages.class.getName());
    }

    @Test
    void unreadableMessageGoesToTheDeadLetterQueue() {
        String dlq = RozkladEvents.Queues.deadLetterQueue(RozkladEvents.Queues.NOTIFICATION_EVENTS);
        long before = messagesIn(dlq);
        MessageProperties properties = new MessageProperties();
        properties.setContentType(MessageProperties.CONTENT_TYPE_JSON);
        rabbit.send(RozkladEvents.EXCHANGE, RozkladEvents.ORDER_PUBLISHED,
                new Message("{not json".getBytes(), properties));
        await(WAIT, () -> messagesIn(dlq) == before + 1);
        rabbit.receive(dlq, 1000);
    }

    private void publish(RozkladEvent event) {
        rabbit.convertAndSend(RozkladEvents.EXCHANGE, RozkladEvents.routingKey(event), event);
    }

    private boolean processed(UUID eventId) {
        Integer count = jdbc.queryForObject("select count(*) from processed_event where event_id = ?", Integer.class,
                eventId);
        return count != null && count == 1;
    }

    private int queuedFor(long chatId) {
        Integer count = jdbc.queryForObject("select count(*) from outbound_message where chat_id = ?", Integer.class,
                chatId);
        return count == null ? 0 : count;
    }

    private long messagesIn(String queue) {
        var info = amqpAdmin.getQueueInfo(queue);
        return info == null ? 0 : info.getMessageCount();
    }
}
