package ua.vtc.rozklad.core.journal.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.calendar.BellProfile;
import ua.vtc.rozklad.core.calendar.BellTimes;

/** {@code If-None-Match} parsing and the parts of the ETag that move with the clock (§11.4). */
class GradebookEtagTest {

    @Test
    void ifNoneMatchAcceptsListsWeakTagsAndTheWildcard() {
        String etag = "\"r3-abc\"";
        assertThat(GradebookReadService.matches(etag, etag)).isTrue();
        assertThat(GradebookReadService.matches("\"r2-abc\", \"r3-abc\"", etag)).isTrue();
        assertThat(GradebookReadService.matches("W/\"r3-abc\"", etag)).isTrue();
        assertThat(GradebookReadService.matches("*", etag)).isTrue();
        assertThat(GradebookReadService.matches("\"r3-abd\"", etag)).isFalse();
        assertThat(GradebookReadService.matches("r3-abc", etag)).isFalse();
    }

    @Test
    void subgroupNumbersComeFromTheColumnsAndFromASplitLoad() {
        assertThat(GradebookReadService.subgroupNumbers(List.of(2, 1, 2), false, List.of(1, 2, 3)))
                .containsExactly(1, 2);
        assertThat(GradebookReadService.subgroupNumbers(List.of(), true, List.of(2, 1))).containsExactly(1, 2);
        assertThat(GradebookReadService.subgroupNumbers(List.of(), false, List.of(1, 2))).isEmpty();
    }

    @Test
    void theStartedPairsOfTodayChangeAtEachPairStart() {
        BellProfile profile = new BellProfile("Тест");
        profile.addSlot(5, 1, LocalTime.of(8, 30), LocalTime.of(9, 30));
        profile.addSlot(5, 2, LocalTime.of(9, 40), LocalTime.of(10, 40));
        profile.addSlot(5, 3, LocalTime.of(11, 0), LocalTime.of(12, 0));
        BellTimes bells = BellTimes.of(profile);
        LocalDate friday = LocalDate.of(2026, 11, 20);

        assertThat(JournalTime.startedPairsToday(bells, new JournalTime.Now(friday, LocalTime.of(8, 29))))
                .isZero();
        assertThat(JournalTime.startedPairsToday(bells, new JournalTime.Now(friday, LocalTime.of(9, 40))))
                .isEqualTo(2);
        assertThat(JournalTime.startedPairsToday(BellTimes.none(), new JournalTime.Now(friday, LocalTime.NOON)))
                .isZero();
        assertThat(JournalTime.startOf(bells, friday, 3)).isEqualTo(LocalTime.of(11, 0));
        assertThat(JournalTime.startOf(bells, friday, 4)).isNull();
    }

    @Test
    void theBellFingerprintMovesWithAnyBellTime() {
        BellProfile profile = new BellProfile("Тест");
        profile.addSlot(5, 1, LocalTime.of(8, 30), LocalTime.of(9, 30));
        BellProfile moved = new BellProfile("Тест");
        moved.addSlot(5, 1, LocalTime.of(8, 30), LocalTime.of(9, 50));

        assertThat(JournalTime.fingerprint(BellTimes.of(profile))).isEqualTo("51=08:30-09:30;")
                .isNotEqualTo(JournalTime.fingerprint(BellTimes.of(moved)));
        assertThat(JournalTime.fingerprint(BellTimes.none())).isEmpty();
    }
}
