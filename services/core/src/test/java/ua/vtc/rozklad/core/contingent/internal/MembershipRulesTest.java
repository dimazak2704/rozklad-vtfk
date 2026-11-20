package ua.vtc.rozklad.core.contingent.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.contingent.MembershipEndReason;
import ua.vtc.rozklad.core.contingent.MembershipReason;
import ua.vtc.rozklad.core.contingent.MembershipSpan;
import ua.vtc.rozklad.core.contingent.StudentStatus;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;

class MembershipRulesTest {

    private static final UUID STUDENT = UUID.randomUUID();
    private static final UUID KI1 = UUID.randomUUID();
    private static final UUID KI2 = UUID.randomUUID();
    private static final Function<UUID, String> CODES = id -> id.equals(KI1) ? "4КІ1" : "4КІ2";
    private static final LocalDate SEP_1 = LocalDate.of(2026, 9, 1);
    private static final LocalDate FEB_1 = LocalDate.of(2027, 2, 1);

    @Test
    void enrollOpensASpanFromTheDate() {
        MembershipRules.Plan plan = MembershipRules.plan(List.of(), MembershipAction.ENROLL, KI1, SEP_1, CODES);

        assertThat(plan.close()).isNull();
        assertThat(plan.open().groupId()).isEqualTo(KI1);
        assertThat(plan.open().validFrom()).isEqualTo(SEP_1);
        assertThat(plan.open().validTo()).isNull();
        assertThat(plan.open().reason()).isEqualTo(MembershipReason.ENROLL);
    }

    @Test
    void enrollWhileStudyingIsRefusedWithTheGroup() {
        List<MembershipSpan> spans = List.of(open(KI1, SEP_1));

        assertThatThrownBy(() -> MembershipRules.plan(spans, MembershipAction.ENROLL, KI2, FEB_1, CODES))
                .isInstanceOf(BusinessRuleException.class)
                .hasMessageContaining("4КІ1")
                .extracting("code").isEqualTo(MembershipRules.ALREADY_STUDYING);
    }

    @Test
    void enrollBeforeALaterSpanIsRefused() {
        List<MembershipSpan> spans = List.of(open(KI1, FEB_1));

        assertThatThrownBy(() -> MembershipRules.plan(spans, MembershipAction.ENROLL, KI2, SEP_1, CODES))
                .extracting("code").isEqualTo(MembershipRules.LATER_EXISTS);
    }

    @Test
    void transferClosesTheDayBeforeAndOpensTheNewGroup() {
        MembershipSpan current = open(KI1, SEP_1);

        MembershipRules.Plan plan = MembershipRules.plan(List.of(current), MembershipAction.TRANSFER, KI2, FEB_1,
                CODES);

        assertThat(plan.close()).isEqualTo(current);
        assertThat(plan.closeTo()).isEqualTo(LocalDate.of(2027, 1, 31));
        assertThat(plan.endReason()).isEqualTo(MembershipEndReason.TRANSFER);
        assertThat(plan.open().groupId()).isEqualTo(KI2);
        assertThat(plan.open().validFrom()).isEqualTo(FEB_1);
        assertThat(plan.open().reason()).isEqualTo(MembershipReason.TRANSFER);
        assertThat(MembershipRules.overlapping(MembershipRules.apply(List.of(current), plan))).isFalse();
    }

    @Test
    void transferKeepsAnEndAlreadyRecorded() {
        MembershipSpan current = closed(KI1, SEP_1, LocalDate.of(2027, 3, 31), MembershipEndReason.LEAVE);

        MembershipRules.Plan plan = MembershipRules.plan(List.of(current), MembershipAction.TRANSFER, KI2, FEB_1,
                CODES);

        assertThat(plan.open().validTo()).isEqualTo(LocalDate.of(2027, 3, 31));
        assertThat(plan.open().endReason()).isEqualTo(MembershipEndReason.LEAVE);
    }

    @Test
    void transferToTheSameGroupIsRefused() {
        assertThatThrownBy(() -> MembershipRules.plan(List.of(open(KI1, SEP_1)), MembershipAction.TRANSFER, KI1, FEB_1,
                CODES)).extracting("code").isEqualTo(MembershipRules.SAME_GROUP);
    }

    @Test
    void changeOnTheFirstDayOfTheSpanIsRefused() {
        assertThatThrownBy(() -> MembershipRules.plan(List.of(open(KI1, SEP_1)), MembershipAction.EXPEL, null, SEP_1,
                CODES)).extracting("code").isEqualTo(MembershipRules.TOO_EARLY);
    }

    @Test
    void leaveOrExpelWithoutStudiesIsRefused() {
        assertThatThrownBy(() -> MembershipRules.plan(List.of(), MembershipAction.LEAVE, null, FEB_1, CODES))
                .isInstanceOf(BusinessRuleException.class)
                .hasMessage("На 01.02.2027 студент не навчається в жодній групі.")
                .extracting("code").isEqualTo(MembershipRules.NOT_STUDYING);
    }

    @Test
    void leaveAndExpelCloseTheSpan() {
        MembershipSpan current = open(KI1, SEP_1);

        MembershipRules.Plan leave = MembershipRules.plan(List.of(current), MembershipAction.LEAVE, null, FEB_1, CODES);
        MembershipRules.Plan expel = MembershipRules.plan(List.of(current), MembershipAction.EXPEL, null, FEB_1, CODES);

        assertThat(leave.endReason()).isEqualTo(MembershipEndReason.LEAVE);
        assertThat(leave.open()).isNull();
        assertThat(expel.endReason()).isEqualTo(MembershipEndReason.EXPEL);
        assertThat(expel.closeTo()).isEqualTo(LocalDate.of(2027, 1, 31));
    }

    @Test
    void returnNeedsALeaveOrAnExpulsion() {
        List<MembershipSpan> transferred = List.of(closed(KI1, SEP_1, LocalDate.of(2026, 12, 31),
                MembershipEndReason.TRANSFER));
        assertThatThrownBy(() -> MembershipRules.plan(transferred, MembershipAction.RETURN, KI1, FEB_1, CODES))
                .extracting("code").isEqualTo(MembershipRules.RETURN_WITHOUT_BREAK);
        assertThatThrownBy(() -> MembershipRules.plan(List.of(), MembershipAction.RETURN, KI1, FEB_1, CODES))
                .extracting("code").isEqualTo(MembershipRules.RETURN_WITHOUT_BREAK);

        List<MembershipSpan> onLeave = List.of(closed(KI1, SEP_1, LocalDate.of(2026, 12, 31), MembershipEndReason.LEAVE));
        MembershipRules.Plan plan = MembershipRules.plan(onLeave, MembershipAction.RETURN, KI2, FEB_1, CODES);
        assertThat(plan.open().reason()).isEqualTo(MembershipReason.RETURN);
        assertThat(plan.open().groupId()).isEqualTo(KI2);
    }

    @Test
    void overlapIsFoundInAnyOrder() {
        MembershipSpan later = open(KI2, FEB_1);
        MembershipSpan earlier = closed(KI1, SEP_1, FEB_1, MembershipEndReason.TRANSFER);
        MembershipSpan adjacent = closed(KI1, SEP_1, FEB_1.minusDays(1), MembershipEndReason.TRANSFER);

        assertThat(MembershipRules.overlapping(List.of(later, earlier))).isTrue();
        assertThat(MembershipRules.overlapping(List.of(later, adjacent))).isFalse();
        assertThat(MembershipRules.overlapping(List.of(open(KI1, SEP_1), later))).isTrue();
        assertThat(MembershipRules.overlapping(List.of())).isFalse();
    }

    @Test
    void statusIsDerivedFromTheHistory() {
        LocalDate lastDay = LocalDate.of(2026, 12, 31);
        assertThat(MembershipRules.statusOn(List.of(), SEP_1)).isEqualTo(StudentStatus.NOT_ENROLLED);
        assertThat(MembershipRules.statusOn(List.of(open(KI1, FEB_1)), SEP_1)).isEqualTo(StudentStatus.NOT_ENROLLED);
        assertThat(MembershipRules.statusOn(List.of(open(KI1, SEP_1)), FEB_1)).isEqualTo(StudentStatus.STUDYING);
        assertThat(MembershipRules.statusOn(List.of(closed(KI1, SEP_1, lastDay, MembershipEndReason.LEAVE)), FEB_1))
                .isEqualTo(StudentStatus.ACADEMIC_LEAVE);
        assertThat(MembershipRules.statusOn(List.of(closed(KI1, SEP_1, lastDay, MembershipEndReason.EXPEL)), FEB_1))
                .isEqualTo(StudentStatus.EXPELLED);
        assertThat(MembershipRules.statusOn(List.of(closed(KI1, SEP_1, lastDay, MembershipEndReason.GRADUATE)), FEB_1))
                .isEqualTo(StudentStatus.GRADUATED);
        assertThat(MembershipRules.statusOn(List.of(closed(KI1, SEP_1, lastDay, MembershipEndReason.LEAVE)), lastDay))
                .isEqualTo(StudentStatus.STUDYING);
    }

    private static MembershipSpan open(UUID group, LocalDate from) {
        return new MembershipSpan(UUID.randomUUID(), STUDENT, group, from, null, MembershipReason.ENROLL, null);
    }

    private static MembershipSpan closed(UUID group, LocalDate from, LocalDate to, MembershipEndReason end) {
        return new MembershipSpan(UUID.randomUUID(), STUDENT, group, from, to, MembershipReason.ENROLL, end);
    }
}
