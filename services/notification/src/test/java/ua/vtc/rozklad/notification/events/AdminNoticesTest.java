package ua.vtc.rozklad.notification.events;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.events.GenerationCompleted.ConstraintScore;

/** Which rows of a generation's score analysis the admin texts call violations. */
class AdminNoticesTest {

    private static final ConstraintScore WINDOWS = new ConstraintScore("Вікна в групи", 3, "0hard/-30soft");
    private static final ConstraintScore OVERLAP = new ConstraintScore("Накладка викладача", 2, "-2hard/0soft");
    /** «Не враховувати»: the solver lists the matches of a zero-weight rule with a zero score. */
    private static final ConstraintScore IGNORED = new ConstraintScore("4-та пара зміни", 212, "0hard/0soft",
            "Late pair", false, 212);
    private static final ConstraintScore BONUS = new ConstraintScore("Бонус", 9, "0hard/9soft", "bonus", true, null);

    @Test
    void penaltiesCountAndIgnoredRulesAndRewardsDoNot() {
        assertThat(AdminNotices.counted(WINDOWS)).isTrue();
        assertThat(AdminNotices.counted(OVERLAP)).isTrue();
        assertThat(AdminNotices.counted(new ConstraintScore("Дробова вага", 1, "0hard/-0.5soft"))).isTrue();
        assertThat(AdminNotices.counted(IGNORED)).isFalse();
        assertThat(AdminNotices.counted(new ConstraintScore("Нуль", 4, "-0hard/0.0soft"))).isFalse();
        assertThat(AdminNotices.counted(BONUS)).isFalse();
        assertThat(AdminNotices.counted(new ConstraintScore("Стара подія", 5, null)))
                .as("an event without a score keeps the old behaviour").isTrue();
    }

    @Test
    void theTelegramSummaryLeavesOutIgnoredRulesAndRewards() {
        assertThat(AdminNotices.topPenalties(List.of(IGNORED, BONUS, WINDOWS, OVERLAP)))
                .isEqualTo("\nНайбільше порушень:\n• Вікна в групи — 3\n• Накладка викладача — 2");
        assertThat(AdminNotices.topPenalties(List.of(IGNORED, BONUS))).isEmpty();
    }
}
