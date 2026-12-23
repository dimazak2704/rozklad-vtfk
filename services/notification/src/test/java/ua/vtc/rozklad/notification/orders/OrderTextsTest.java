package ua.vtc.rozklad.notification.orders;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.OrderRowType;
import ua.vtc.rozklad.contracts.events.OrderPayload.Item;
import ua.vtc.rozklad.notification.support.Order35;

class OrderTextsTest {

    @Test
    void groupMessageShowsWhatChangedCompactly() {
        String text = OrderTexts.forGroup(Order35.payload(), "4КІ1",
                OrderRows.forGroup(Order35.payload(), "4КІ1"), true);
        assertThat(text).isEqualTo("""
                📢 <b>4КІ1</b> · зміни на понеділок, 19 жовтня
                Розпорядження №35 · знаменник

                🔁 <b>2 пара</b>: <b>НДКС · Непийвода</b>, ауд. 6
                      замість <s>СТП · Кренцін</s> · взаємна заміна

                <i>Повний текст розпорядження — на зображенні.</i>""");
    }

    @Test
    void groupMessageOfACorrectionShowsOnlyWhatChanged() {
        String text = OrderTexts.correctionForGroup(Order35.corrected(), "4КІ1",
                OrderRows.correctedForGroup(Order35.corrected(), "4КІ1"), true);
        assertThat(text).isEqualTo("""
                ✏️ <b>4КІ1</b> · Виправлено розпорядження №35
                Зміни на понеділок, 19 жовтня · знаменник

                🔁 <b>2 пара</b>: <b>НДКС · Непийвода</b>, ауд. 12
                      замість <s>СТП · Кренцін</s> · взаємна заміна

                🚪 <b>3 пара</b>: аудиторія <b>12</b>

                🚫 Більше не діє: <s>🔁 2 пара: НДКС · Непийвода, ауд. 6 замість СТП · Кренцін · взаємна заміна</s>

                <i>Виправлене розпорядження повністю — на зображенні.</i>""");
    }

    /** Without LibreOffice no picture follows, so the text must not point at one. */
    @Test
    void withoutAPictureAGroupMessageDoesNotPromiseOne() {
        assertThat(OrderTexts.forGroup(Order35.payload(), "4КІ1", OrderRows.forGroup(Order35.payload(), "4КІ1"),
                false)).doesNotContain("на зображенні").endsWith("взаємна заміна");
        assertThat(OrderTexts.correctionForGroup(Order35.corrected(), "4КІ1",
                OrderRows.correctedForGroup(Order35.corrected(), "4КІ1"), false)).doesNotContain("на зображенні");
    }

    @Test
    void teacherHearsOnlyHisRowsOfACorrection() {
        OrderRows.Corrected rows = OrderRows.correctedForTeacher(Order35.corrected(), "Непийвода");

        assertThat(OrderTexts.correctionForTeacher(Order35.corrected(), rows))
                .startsWith("✏️ <b>Ваші зміни у виправленому розпорядженні №35</b>\nНа понеділок, 19 жовтня · знаменник")
                .contains("<b>4КІ1, 2 пара</b>: <b>НДКС · Непийвода</b>, ауд. 12")
                .doesNotContain("3 пара");
        assertThat(OrderTexts.correctedPlain(rows)).containsExactly(
                "🔁 4КІ1, 2 пара: НДКС · Непийвода, ауд. 12 замість СТП · Кренцін · взаємна заміна",
                "Більше не діє: 🔁 4КІ1, 2 пара: НДКС · Непийвода, ауд. 6 замість СТП · Кренцін · взаємна заміна");
        assertThat(OrderRows.correctedForTeacher(Order35.payload(), "Непийвода").isEmpty())
                .as("a first publication is not a correction").isTrue();
    }

    @Test
    void adminSummaryOfACorrectionCountsTheChangedRows() {
        assertThat(OrderTexts.adminSummary(Order35.corrected(), 1, 2, List.of(), true, false, ""))
                .startsWith("📄 <b>Опубліковано виправлене розпорядження №35</b>")
                .contains("Виправлено рядків: нових чи змінених 2, вилучених 1");
        assertThat(OrderTexts.pictureCaption(Order35.corrected()))
                .isEqualTo("Розпорядження №35 (виправлене) на 19.10.2026");
    }

    @Test
    void everyRowTypeHasItsOwnWording() {
        assertThat(OrderTexts.describe(Order35.row("1ТК1", "1-4", OrderRowType.BLOCK, "ЗУ", "Ємельяненко", null,
                null, null, "204", null), false)).isEqualTo("📌 <b>1–4 пари</b>: <b>ЗУ · Ємельяненко</b>, ауд. 204");
        assertThat(OrderTexts.describe(Order35.row("1ТК1", "1", OrderRowType.CANCELLATION, "Ін. мова",
                "Крисак Л. (п.)", "Відп.", null, null, null, null), false))
                .isEqualTo("❌ <b>1 пара</b>: пари не буде\n      <s>Ін. мова · Крисак Л. (п.)</s> · викладач відсутній");
        assertThat(OrderTexts.describe(Order35.row("1ОП2", "4", OrderRowType.ADDITIONAL, null, null, null, "БЖ",
                "Погосян", "403", null), true)).isEqualTo("➕ <b>1ОП2, 4 пара</b>: додатково <b>БЖ · Погосян</b>, ауд. 403");
        assertThat(OrderTexts.describe(Order35.row("2КІ1", "6", OrderRowType.FINISHED, "Іст.Укр.", "Романюк",
                "Вичит.", null, null, null, null), false))
                .isEqualTo("🏁 <b>6 пара</b>: пари не буде (вичитано)\n      <s>Іст.Укр. · Романюк</s>");
        assertThat(OrderTexts.describe(Order35.row("1ОБ", "4", OrderRowType.AS_SCHEDULED, null, null, null, null,
                null, null, null), false)).isEqualTo("↩️ <b>4 пара</b>: за розкладом");
        assertThat(OrderTexts.describe(Order35.row("1РТ1", "1", OrderRowType.ROOM_CHANGE, null, null, null, null,
                null, "401", null), false)).isEqualTo("🚪 <b>1 пара</b>: аудиторія <b>401</b>");
        assertThat(OrderTexts.describe(Order35.row("1КІ2", "2", OrderRowType.MERGE_SUBGROUPS, "Ін.мова",
                "Крисак Л. (п.)", "Відп.", "Ін.мова", "Можаровська", "12", null), false))
                .isEqualTo("👥 <b>2 пара</b>: обидві підгрупи разом — <b>Ін.мова · Можаровська</b>, ауд. 12"
                        + "\n      замість <s>Ін.мова · Крисак Л. (п.)</s> · викладач відсутній");
    }

    /** A teacher reads that his own lesson moves; a group and the document keep the short row. */
    @Test
    void aTeacherReadsAboutTheNewRoomOfHisLesson() {
        Item row = new Item(UUID.randomUUID(), "4КІ1", "3-4", OrderRowType.ROOM_CHANGE, null, null, null, null, null,
                "12", null, "Непийвода");
        assertThat(OrderTexts.describe(row, true))
                .isEqualTo("🚪 <b>4КІ1, 3–4 пари</b>: нова аудиторія <b>12</b>");
        assertThat(OrderTexts.plain(row)).isEqualTo("🚪 4КІ1, 3–4 пари: нова аудиторія 12");
        assertThat(OrderTexts.describe(row, false)).isEqualTo("🚪 <b>3–4 пари</b>: аудиторія <b>12</b>");
    }

    /** A letter has no strike-through: the lesson that will not take place follows a dash, not «пари не буде НДКС». */
    @Test
    void aLetterRowNamesTheCancelledLessonAfterADash() {
        assertThat(OrderTexts.plain(Order35.row("4КІ2", "1", OrderRowType.CANCELLATION, "НДКС", "Непийвода", "Відп.",
                null, null, null, null)))
                .isEqualTo("❌ 4КІ2, 1 пара: пари не буде — НДКС · Непийвода · викладач відсутній");
        assertThat(OrderTexts.plain(Order35.row("2КІ1", "6", OrderRowType.FINISHED, "Іст.Укр.", "Романюк", "Вичит.",
                null, null, null, null))).isEqualTo("🏁 2КІ1, 6 пара: пари не буде (вичитано) — Іст.Укр. · Романюк");
        assertThat(OrderTexts.plain(Order35.row("4КІ3", "2", OrderRowType.REPLACEMENT, "КБ", "Непийвода", "Відп.",
                "СТП", "Кренцін", "14", null)))
                .isEqualTo("🔁 4КІ3, 2 пара: СТП · Кренцін, ауд. 14 замість КБ · Непийвода · викладач відсутній");
    }

    @Test
    void textsAreEscaped() {
        assertThat(OrderTexts.describe(Order35.row("1ТК1", "1", OrderRowType.REPLACEMENT, "A<b>", "B&C", null,
                "X", "Y", "1", null), false)).contains("A&lt;b&gt;", "B&amp;C").doesNotContain("<b>A");
    }

    @Test
    void adminSummaryCountsWhatWasSent() {
        String summary = OrderTexts.adminSummary(Order35.payload(), 2, 5, List.of("Ганза"), true, false, "");
        assertThat(summary).startsWith("📄 <b>Опубліковано розпорядження №35</b>\nПонеділок, 19 жовтня 2026 · знаменник")
                .contains("Змін: 16 · заміна аудиторій: 0 · приміток: 5")
                .contains("Надіслано: 2 чатам груп, 5 викладачам")
                .contains("⚠️ Без Telegram: Ганза")
                .doesNotContain("конвертер", "Чатам груп не надсилалося");
        assertThat(OrderTexts.adminSummary(Order35.payload(), 1, 1, List.of(), false, false, ""))
                .contains("1 чату групи, 1 викладачу")
                .contains("Зображення не надсилалося");
        assertThat(OrderTexts.adminSummary(Order35.payload(), 5, 21, List.of(), true, false, ""))
                .contains("Надіслано: 5 чатам груп, 21 викладачу");
        assertThat(OrderTexts.adminSummary(Order35.payload(), 21, 0, List.of(), true, false, ""))
                .contains("Надіслано: 21 чату групи, 0 викладачам");
    }

    /** A past-dated order skips group chats: admins are told why they got none. */
    @Test
    void adminSummaryOfAnOrderBeforeThePublicWindowSaysWhyNoGroupChatGotIt() {
        assertThat(OrderTexts.adminSummary(Order35.payload(), 0, 2, List.of(), true, true, ""))
                .contains("Надіслано: 0 чатам груп, 2 викладачам\nℹ️ Чатам груп не надсилалося: цей день уже в архіві, "
                        + "його бачить лише персонал.");
    }
}
