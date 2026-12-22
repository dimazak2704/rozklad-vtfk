package ua.vtc.rozklad.notification.substitution;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import org.assertj.core.groups.Tuple;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.ConfirmationDecision;
import ua.vtc.rozklad.contracts.SubstitutionRequestMode;
import ua.vtc.rozklad.contracts.events.SubstitutionConfirmationRequested;
import ua.vtc.rozklad.notification.support.Order35;
import ua.vtc.rozklad.notification.telegram.ReplyMarkup.InlineButton;

class SubstitutionTextsTest {

    private static final Instant NOW = Instant.parse("2026-10-18T15:30:00Z");
    private static final String NDKS = "Надійність, діагностика та експлуатація комп'ютерних систем і мереж";

    @Test
    void requestListsEverythingTheTeacherNeeds() {
        SubstitutionRequest request = SubstitutionRequest.from(event(1), NOW);
        assertThat(SubstitutionTexts.request(request, false, NOW)).isEqualTo("""
                🙋 <b>Прохання про заміну</b>

                📅 Понеділок, 19 жовтня
                🕘 2 пара · 09:40–10:40
                👥 4КІ1 (1 підгрупа)
                📘 Надійність, діагностика та експлуатація комп'ютерних систем і мереж
                🚪 Аудиторія 6
                👤 Замість: Кренцін М.Д.

                Будь ласка, дайте відповідь до 18.10 о 20:00.""");
        assertThat(SubstitutionTexts.request(request, true, NOW))
                .startsWith("⏰ <b>Нагадування: потрібна ваша відповідь</b>");
        assertThat(SubstitutionTexts.buttons(Order35.CHANGE_4KI1).rows().getFirst())
                .extracting(InlineButton::text, InlineButton::callbackData)
                .containsExactly(
                        Tuple.tuple("✅ Підтверджую", "sr:c:" + Order35.CHANGE_4KI1),
                        Tuple.tuple("❌ Не можу", "sr:d:" + Order35.CHANGE_4KI1));
    }

    /** At 20:00 sharp the reminder goes out: «дайте відповідь до 20:00» would read as a mistake. */
    @Test
    void aPassedDeadlineIsSaidToBeOverAndTheAnswerIsStillWelcome() {
        SubstitutionRequest request = SubstitutionRequest.from(event(1), NOW);
        Instant deadline = request.getDeadline();
        String over = "Строк відповіді минув 18.10 о 20:00. Відповісти ще можна: диспетчер чекає, щоб знати, "
                + "чи шукати іншого викладача.";

        assertThat(SubstitutionTexts.request(request, true, deadline))
                .startsWith("⏰ <b>Нагадування: потрібна ваша відповідь</b>").endsWith("\n\n" + over)
                .doesNotContain("дайте відповідь до");
        assertThat(SubstitutionTexts.request(request, false, deadline.plusSeconds(60))).endsWith(over);
        assertThat(SubstitutionTexts.request(request, true, deadline.minusSeconds(1)))
                .as("the dispatcher asked again: a new deadline is ahead")
                .endsWith("Будь ласка, дайте відповідь до 18.10 о 20:00.");

        SubstitutionRequest.Details before = request.details();
        request.refresh(event(1, "214"), NOW);
        assertThat(SubstitutionTexts.update(request, before, deadline)).contains("Нова аудиторія: 214").endsWith(over);
    }

    @Test
    void noticeOfAnotherDisciplineSaysWhatItReplaces() {
        SubstitutionRequest request = SubstitutionRequest.from(notice("MUTUAL"), NOW);
        assertThat(request.getStatus()).isEqualTo(ChangeStatus.CONFIRMED);
        assertThat(request.isAwaitingAnswer()).isTrue();
        assertThat(SubstitutionTexts.notice(request)).isEqualTo("""
                📌 <b>Вам поставили заміну</b>

                📅 Понеділок, 19 жовтня
                🕘 2 пара · 09:40–10:40
                👥 4КІ1
                📘 Надійність, діагностика та експлуатація комп'ютерних систем і мереж
                🔁 Замість «Сучасні технології проєктування» (Кренцін М.Д.) — взаємна заміна
                🚪 Аудиторія 6

                Якщо не можете, натисніть «Не можу» — диспетчер обере інший варіант.""");
        assertThat(SubstitutionTexts.notice(SubstitutionRequest.from(notice("ABSENT"), NOW)))
                .contains("🔁 Замість «Сучасні технології проєктування» (Кренцін М.Д.)\n")
                .doesNotContain("взаємна", "👤 Замість");
        assertThat(SubstitutionTexts.noticeButtons(Order35.CHANGE_4KI1).rows().getFirst())
                .extracting(InlineButton::text, InlineButton::callbackData)
                .containsExactly(
                        Tuple.tuple("👍 Добре", "sr:c:" + Order35.CHANGE_4KI1),
                        Tuple.tuple("❌ Не можу", "sr:d:" + Order35.CHANGE_4KI1));
    }

    @Test
    void requestOfAnotherDisciplineAlsoSaysWhatItReplaces() {
        SubstitutionConfirmationRequested event = new SubstitutionConfirmationRequested(UUID.randomUUID(), NOW, 1,
                Order35.CHANGE_4KI1, Order35.TEACHER_NEPYIVODA, Order35.DATE, 2, null, null, "4КІ1", 0, NDKS,
                "Кренцін М.Д.", null, Instant.parse("2026-10-18T17:00:00Z"), SubstitutionRequestMode.CONFIRM,
                ChangeKind.REPLACE_DISCIPLINE, "Сучасні технології проєктування", "ABSENT");
        assertThat(SubstitutionTexts.request(SubstitutionRequest.from(event, NOW), false, NOW))
                .startsWith("🙋 <b>Прохання про заміну</b>")
                .contains("🔁 Замість «Сучасні технології проєктування» (Кренцін М.Д.)")
                .endsWith("Будь ласка, дайте відповідь до 18.10 о 20:00.");
    }

    @Test
    void updatedRequestNamesTheNewRoomAndKeepsTheDeadline() {
        SubstitutionRequest request = SubstitutionRequest.from(event(0, "108"), NOW);
        SubstitutionRequest.Details before = request.details();
        request.refresh(event(0, "214"), NOW);

        assertThat(SubstitutionTexts.differs(before, request.details())).isTrue();
        assertThat(SubstitutionTexts.update(request, before, NOW)).isEqualTo("""
                ✏️ <b>Заміну змінено</b>
                Нова аудиторія: 214 (була 108)

                📅 Понеділок, 19 жовтня
                🕘 2 пара · 09:40–10:40
                👥 4КІ1
                📘 Надійність, діагностика та експлуатація комп'ютерних систем і мереж
                🚪 Аудиторія 214
                👤 Замість: Кренцін М.Д.

                Будь ласка, дайте відповідь до 18.10 о 20:00.""");
    }

    @Test
    void updatedNoticeNamesTheRoomEvenWithoutAPreviousOne() {
        SubstitutionRequest notice = SubstitutionRequest.from(notice("ABSENT", null), NOW);
        SubstitutionRequest.Details before = notice.details();
        notice.refresh(notice("ABSENT", "214"), NOW);

        assertThat(SubstitutionTexts.update(notice, before, NOW)).isEqualTo("""
                ✏️ <b>Заміну змінено</b>
                Нова аудиторія: 214

                📅 Понеділок, 19 жовтня
                🕘 2 пара · 09:40–10:40
                👥 4КІ1
                📘 Надійність, діагностика та експлуатація комп'ютерних систем і мереж
                🔁 Замість «Сучасні технології проєктування» (Кренцін М.Д.)
                🚪 Аудиторія 214

                Якщо не можете, натисніть «Не можу» — диспетчер обере інший варіант.""");
    }

    /**
     * A request already confirmed (by the teacher or for him) only informs: what changed and the details, no
     * deadline, no request to confirm again and no buttons. A pending request keeps its ✅/❌.
     */
    @Test
    void updateOfAConfirmedRequestOnlyInforms() {
        SubstitutionRequest.Details before = SubstitutionRequest.from(event(0, "108"), NOW).details();
        SubstitutionRequest request = SubstitutionRequest.from(event(0, "214"), NOW);
        assertThat(SubstitutionTexts.updateKeyboard(request)).isNotNull();
        request.changeStatus(ChangeStatus.CONFIRMED, NOW);

        assertThat(SubstitutionTexts.update(request, before, NOW)).isEqualTo("""
                ✏️ <b>Заміну змінено</b>
                Нова аудиторія: 214 (була 108)

                📅 Понеділок, 19 жовтня
                🕘 2 пара · 09:40–10:40
                👥 4КІ1
                📘 Надійність, діагностика та експлуатація комп'ютерних систем і мереж
                🚪 Аудиторія 214
                👤 Замість: Кренцін М.Д.

                Заміна вже підтверджена, відповідати не потрібно.""");
        assertThat(SubstitutionTexts.updateKeyboard(request)).isNull();
    }

    @Test
    void whatChangedNamesEveryVisibleDetailInOneLine() {
        SubstitutionRequest.Details base = SubstitutionRequest.from(event(0, "108"), NOW).details();
        assertThat(SubstitutionTexts.differs(base, SubstitutionRequest.from(event(0, "108"), NOW).details()))
                .isFalse();
        assertThat(SubstitutionTexts.whatChanged(base, SubstitutionRequest.from(event(0, null), NOW).details()))
                .isEqualTo("Аудиторію більше не вказано (була 108)");
        assertThat(SubstitutionTexts.whatChanged(base, SubstitutionRequest.from(event(1, "108"), NOW).details()))
                .isEqualTo("Змінено: групу");
        assertThat(SubstitutionTexts.whatChanged(base, SubstitutionRequest.from(event(1, "214"), NOW).details()))
                .isEqualTo("Нова аудиторія: 214 (була 108); змінено також: групу");
        SubstitutionRequest.Details otherTeacher = new SubstitutionRequest.Details(base.lessonDate(), base.pair(),
                base.lastPair(), base.startsAt(), base.endsAt(), base.groupCode(), base.subgroup(), base.disciplineName(),
                base.changeKind(), base.originalDisciplineName(), "Ганза", base.reasonCode(), base.roomName());
        assertThat(SubstitutionTexts.whatChanged(base, otherTeacher)).isEqualTo("Змінено деталі заміни");
        SubstitutionRequest.Details laterPair = new SubstitutionRequest.Details(base.lessonDate(), 3, 3,
                LocalTime.of(10, 50), LocalTime.of(11, 50), base.groupCode(), base.subgroup(), base.disciplineName(),
                base.changeKind(), base.originalDisciplineName(), base.originalTeacherName(), base.reasonCode(),
                base.roomName());
        assertThat(SubstitutionTexts.whatChanged(base, laterPair)).isEqualTo("Змінено: пару");
    }

    @Test
    void noticeStatesFollowTheAnswerAndKeepButtonsOnlyWhileUnanswered() {
        SubstitutionRequest request = SubstitutionRequest.from(notice("ABSENT"), NOW);
        UUID id = Order35.CHANGE_4KI1;
        assertThat(SubstitutionTexts.noticeState(request, ChangeStatus.CONFIRMED, null)).isNull();
        assertThat(SubstitutionTexts.noticeState(request, ChangeStatus.CONFIRMED, ConfirmationDecision.CONFIRM))
                .startsWith("📌 <b>Вам поставили заміну</b>").endsWith("👍 <b>Добре, заміну прийнято.</b> Дякуємо!");
        assertThat(SubstitutionTexts.noticeState(request, ChangeStatus.DECLINED, ConfirmationDecision.DECLINE))
                .endsWith("❌ <b>Ви відмовилися від заміни.</b> Диспетчер обере інший варіант.");
        assertThat(SubstitutionTexts.noticeState(request, ChangeStatus.APPLIED, ConfirmationDecision.DECLINE))
                .endsWith("❗ <b>Ви повідомили, що не можете.</b> Заміна вже в розпорядженні, тож диспетчера "
                        + "повідомлено: він внесе виправлення.");
        assertThat(SubstitutionTexts.noticeState(request, ChangeStatus.APPLIED, null))
                .endsWith("📄 Заміну внесено до розпорядження.");
        assertThat(SubstitutionTexts.noticeState(request, ChangeStatus.CANCELLED, null)).contains("Заміну скасовано.");

        assertThat(SubstitutionTexts.noticeKeyboard(id, ChangeStatus.APPLIED, null)).isNotNull();
        assertThat(SubstitutionTexts.noticeKeyboard(id, ChangeStatus.CONFIRMED, null)).isNotNull();
        assertThat(SubstitutionTexts.noticeKeyboard(id, ChangeStatus.CONFIRMED, ConfirmationDecision.CONFIRM)).isNull();
        assertThat(SubstitutionTexts.noticeKeyboard(id, ChangeStatus.CANCELLED, null)).isNull();

        assertThat(SubstitutionTexts.noticeToast(ChangeStatus.CONFIRMED, ConfirmationDecision.CONFIRM))
                .isEqualTo("Дякуємо! 👍");
        assertThat(SubstitutionTexts.noticeToast(ChangeStatus.DECLINED, ConfirmationDecision.DECLINE))
                .isEqualTo("Відмову передано диспетчеру");
        assertThat(SubstitutionTexts.noticeToast(ChangeStatus.APPLIED, ConfirmationDecision.DECLINE))
                .isEqualTo("Диспетчера повідомлено");
    }

    @Test
    void finalStatesReplaceTheButtons() {
        SubstitutionRequest request = SubstitutionRequest.from(event(0), NOW);
        assertThat(SubstitutionTexts.finalState(request, ChangeStatus.CONFIRMED))
                .endsWith("✅ <b>Ви підтвердили заміну.</b> Дякуємо!")
                .contains("👥 4КІ1\n")
                .doesNotContain("Будь ласка");
        assertThat(SubstitutionTexts.finalState(request, ChangeStatus.DECLINED)).endsWith(
                "❌ <b>Ви відмовилися від заміни.</b> Диспетчер обере інший варіант.");
        assertThat(SubstitutionTexts.finalState(request, ChangeStatus.CANCELLED)).contains("Заміну скасовано.");
        assertThat(SubstitutionTexts.finalState(request, ChangeStatus.APPLIED)).contains("внесено до розпорядження");
        assertThat(SubstitutionTexts.finalState(request, ChangeStatus.PENDING_CONFIRMATION)).isNull();
        assertThat(SubstitutionTexts.finalState(null, ChangeStatus.CONFIRMED))
                .isEqualTo("<b>Прохання про заміну</b>\n\n✅ <b>Ви підтвердили заміну.</b> Дякуємо!");
        assertThat(SubstitutionTexts.outdated(request)).endsWith("ℹ️ <b>Цей запит уже неактуальний.</b>");
    }

    @Test
    void adminTextsNameTheTeacherAndTheLesson() {
        SubstitutionRequest request = SubstitutionRequest.from(event(0), NOW);
        assertThat(SubstitutionTexts.adminDeclined("Непийвода М.В.", request, ""))
                .isEqualTo("❌ <b>Відмова від заміни</b>\nНепийвода М.В. не може взяти 2 пару 4КІ1 у понеділок, "
                        + "19 жовтня. Оберіть інший варіант на сторінці «Заміни».");
        assertThat(SubstitutionTexts.adminDeclinedUnknown("Непийвода М.В.", Order35.DATE, "4КІ1", ""))
                .isEqualTo("❌ <b>Відмова від заміни</b>\nНепийвода М.В. не може взяти пару 4КІ1 у понеділок, "
                        + "19 жовтня. Оберіть інший варіант на сторінці «Заміни».");
        // день тижня після «у» — у знахідному відмінку
        assertThat(SubstitutionTexts.adminDeclinedUnknown("Непийвода М.В.", java.time.LocalDate.of(2026, 10, 23),
                "4КІ1", "")).contains("не може взяти пару 4КІ1 у п’ятницю, 23 жовтня.");
        assertThat(SubstitutionTexts.adminObjection("Непийвода М.В.", 3, "4КІ1", java.time.LocalDate.of(2026, 10, 21),
                "")).contains("не може взяти 3 пару 4КІ1 у середу, 21 жовтня, а заміна");
        assertThat(SubstitutionTexts.adminObjection("Непийвода М.В.", 2, "4КІ1", Order35.DATE, ""))
                .isEqualTo("❗ <b>Потрібне виправлення розпорядження</b>\nНепийвода М.В. не може взяти 2 пару 4КІ1 "
                        + "у понеділок, 19 жовтня, а заміна вже в опублікованому розпорядженні. Змініть рішення "
                        + "на сторінці «Заміни» — нове піде у виправлення.");
        assertThat(SubstitutionTexts.adminNoTelegram("Ганза", List.of(request), ""))
                .isEqualTo("⚠️ <b>Ганза не підключив Telegram</b>\nЗапит на заміну не надіслано: понеділок, 19 жовтня"
                        + " · 2 пара · 4КІ1 · Надійність, діагностика та експлуатація комп'ютерних систем і мереж.\n"
                        + "Підтвердьте заміну в панелі або зв’яжіться з викладачем.");
        assertThat(SubstitutionTexts.adminNoTelegram("Ганза", List.of(SubstitutionRequest.from(notice("ABSENT"), NOW)),
                "")).isEqualTo("⚠️ <b>Ганза не підключив Telegram — повідомте про заміну самі</b>\n"
                + "Повідомлення не надіслано: понеділок, 19 жовтня · 2 пара · 4КІ1 · " + NDKS + ".");
        assertThat(SubstitutionTexts.adminOverdue("Ганза", request, "")).contains("не відповів до 18.10 о 20:00");
    }

    /** A change over several pairs (DOMAIN §7) reads as the order prints it: «2–3 пари», with bells or without. */
    @Test
    void aChangeOverSeveralPairsNamesThemAll() {
        SubstitutionRequest request = SubstitutionRequest.from(event(0).upToPair(3), NOW);
        assertThat(SubstitutionTexts.request(request, false, NOW)).contains("🕘 2–3 пари · 09:40–10:40\n");
        assertThat(SubstitutionTexts.request(request, true, NOW)).contains("🕘 2–3 пари · 09:40–10:40\n");
        assertThat(SubstitutionTexts.finalState(request, ChangeStatus.CANCELLED)).contains("🕘 2–3 пари · 09:40");
        assertThat(SubstitutionTexts.adminDeclined("Непийвода М.В.", request, ""))
                .contains("не може взяти 2–3 пари 4КІ1 у понеділок, 19 жовтня.");
        assertThat(SubstitutionTexts.adminOverdue("Ганза", request, "")).contains(" · 2–3 пари · 4КІ1");
        assertThat(SubstitutionTexts.adminNoTelegram("Ганза", List.of(request, request), "")).contains("• 2–3 пари · 4КІ1");
        SubstitutionConfirmationRequested bells = event(0).upToPair(3);
        SubstitutionRequest noBells = SubstitutionRequest.from(new SubstitutionConfirmationRequested(bells.eventId(), NOW,
                1, bells.changeId(), bells.teacherId(), bells.date(), 2, null, null, "4КІ1", 0, NDKS, null, null, null,
                SubstitutionRequestMode.NOTIFY, null, null, null).upToPair(3), NOW);
        assertThat(SubstitutionTexts.notice(noBells)).contains("🕘 2–3 пари\n👥 4КІ1");
    }

    /** One pair more or less is news for the teacher even when nothing else changed (no bells: no time to compare). */
    @Test
    void aChangeOfOnlyTheLastPairIsAChangeOfDetails() {
        SubstitutionRequest.Details one = SubstitutionRequest.from(event(0), NOW).details();
        SubstitutionRequest.Details two = SubstitutionRequest.from(event(0).upToPair(3), NOW).details();
        SubstitutionRequest.Details three = SubstitutionRequest.from(event(0).upToPair(4), NOW).details();
        assertThat(SubstitutionTexts.differs(one, two)).isTrue();
        assertThat(SubstitutionTexts.whatChanged(one, two)).isEqualTo("Змінено: пари");
        assertThat(SubstitutionTexts.whatChanged(two, three)).isEqualTo("Змінено: пари");
        assertThat(SubstitutionTexts.differs(one, SubstitutionRequest.from(event(0).upToPair(2), NOW).details()))
                .isFalse();
    }

    /** An additional pair and a block replace nobody: a teacher told of «заміна» looks for whom he replaces. */
    @Test
    void anAdditionalPairAndABlockAreCalledByTheirNamesInEveryMessage() {
        SubstitutionRequest extra = SubstitutionRequest.from(
                ofKind(ChangeKind.ADDITIONAL, SubstitutionRequestMode.CONFIRM), NOW);
        SubstitutionRequest block = SubstitutionRequest.from(
                ofKind(ChangeKind.BLOCK, SubstitutionRequestMode.CONFIRM), NOW);
        assertThat(SubstitutionTexts.request(extra, false, NOW)).startsWith("🙋 <b>Прохання про додаткову пару</b>\n");
        assertThat(SubstitutionTexts.request(block, false, NOW)).startsWith("🙋 <b>Прохання про блок пар</b>\n");
        assertThat(SubstitutionTexts.request(extra, true, NOW))
                .startsWith("⏰ <b>Нагадування: потрібна ваша відповідь про додаткову пару</b>\n");
        assertThat(SubstitutionTexts.request(block, true, NOW))
                .startsWith("⏰ <b>Нагадування: потрібна ваша відповідь про блок пар</b>\n");
        assertThat(SubstitutionTexts.notice(extra)).startsWith("📌 <b>Вам поставили додаткову пару</b>\n");
        assertThat(SubstitutionTexts.notice(block)).startsWith("📌 <b>Вам поставили блок пар</b>\n");
        assertThat(SubstitutionTexts.withdrawn(extra, false)).startsWith("🚫 <b>Додаткову пару скасовано</b>\n");
        assertThat(SubstitutionTexts.withdrawn(block, true))
                .startsWith("↪️ <b>Блок пар передано іншому викладачу</b>\n");
        assertThat(SubstitutionTexts.finalState(extra, ChangeStatus.CONFIRMED))
                .endsWith("Ви підтвердили додаткову пару.</b> Дякуємо!");
        assertThat(SubstitutionTexts.finalState(block, ChangeStatus.CONFIRMED))
                .endsWith("Ви підтвердили блок пар.</b> Дякуємо!");
        assertThat(SubstitutionTexts.adminDeclined("Ганза", extra, ""))
                .startsWith("❌ <b>Відмова від додаткової пари</b>\n");
        assertThat(SubstitutionTexts.adminOverdue("Ганза", block, ""))
                .startsWith("⏰ <b>Немає відповіді щодо блоку пар</b>\n");
        assertThat(SubstitutionTexts.changeSummary(extra.details(), extra.details()))
                .isEqualTo("Змінено деталі додаткової пари");

        for (SubstitutionRequestMode mode : SubstitutionRequestMode.values()) {
            for (ChangeKind kind : List.of(ChangeKind.ADDITIONAL, ChangeKind.BLOCK)) {
                SubstitutionRequest request = SubstitutionRequest.from(ofKind(kind, mode), NOW);
                List<String> texts = new java.util.ArrayList<>(List.of(SubstitutionTexts.notice(request),
                        SubstitutionTexts.update(request, request.details(), NOW),
                        SubstitutionTexts.outdated(request)));
                for (ChangeStatus status : ChangeStatus.values()) {
                    texts.add(SubstitutionTexts.finalState(request, status));
                    texts.add(SubstitutionTexts.noticeState(request, status, null));
                    texts.add(SubstitutionTexts.noticeState(request, status, ConfirmationDecision.CONFIRM));
                    texts.add(SubstitutionTexts.noticeState(request, status, ConfirmationDecision.DECLINE));
                }
                request.changeStatus(ChangeStatus.CONFIRMED, NOW);
                texts.add(SubstitutionTexts.update(request, request.details(), NOW));
                assertThat(texts).as(kind + " " + mode).filteredOn(java.util.Objects::nonNull)
                        .allSatisfy(text -> assertThat(text).doesNotContainIgnoringCase("замін"));
            }
        }
    }

    private static SubstitutionConfirmationRequested ofKind(ChangeKind kind, SubstitutionRequestMode mode) {
        return new SubstitutionConfirmationRequested(UUID.randomUUID(), NOW, 1, Order35.CHANGE_4KI1,
                Order35.TEACHER_NEPYIVODA, Order35.DATE, 2, LocalTime.of(9, 40), LocalTime.of(10, 40), "4КІ1", 0,
                NDKS, null, "6", Instant.parse("2026-10-18T17:00:00Z"), mode, kind, null, null);
    }

    private static SubstitutionConfirmationRequested event(int subgroup) {
        return event(subgroup, "6");
    }

    private static SubstitutionConfirmationRequested event(int subgroup, String room) {
        return new SubstitutionConfirmationRequested(UUID.randomUUID(), NOW, 1, Order35.CHANGE_4KI1,
                Order35.TEACHER_NEPYIVODA, Order35.DATE, 2, LocalTime.of(9, 40), LocalTime.of(10, 40), "4КІ1",
                subgroup, NDKS, "Кренцін М.Д.", room, Instant.parse("2026-10-18T17:00:00Z"), null, null, null, null);
    }

    private static SubstitutionConfirmationRequested notice(String reasonCode) {
        return notice(reasonCode, "6");
    }

    private static SubstitutionConfirmationRequested notice(String reasonCode, String room) {
        return new SubstitutionConfirmationRequested(UUID.randomUUID(), NOW, 1, Order35.CHANGE_4KI1,
                Order35.TEACHER_NEPYIVODA, Order35.DATE, 2, LocalTime.of(9, 40), LocalTime.of(10, 40), "4КІ1", 0,
                NDKS, "Кренцін М.Д.", room, null, SubstitutionRequestMode.NOTIFY, ChangeKind.REPLACE_DISCIPLINE,
                "Сучасні технології проєктування", reasonCode);
    }
}
