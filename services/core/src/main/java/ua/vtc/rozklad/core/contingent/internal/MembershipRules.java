package ua.vtc.rozklad.core.contingent.internal;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;
import ua.vtc.rozklad.core.contingent.MembershipEndReason;
import ua.vtc.rozklad.core.contingent.MembershipReason;
import ua.vtc.rozklad.core.contingent.MembershipSpan;
import ua.vtc.rozklad.core.contingent.StudentStatus;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.text.UkrainianText;

/**
 * Pure rules of the membership history: what a change does to the spans, whether spans overlap and the
 * status on a date. A change dated D means «from D»: the closed span ends on D − 1, the new one starts on D.
 */
public final class MembershipRules {

    public static final String ALREADY_STUDYING = "STUDENT_ALREADY_STUDYING";
    public static final String NOT_STUDYING = "STUDENT_NOT_STUDYING";
    public static final String SAME_GROUP = "TRANSFER_SAME_GROUP";
    public static final String TOO_EARLY = "MEMBERSHIP_TOO_EARLY";
    public static final String LATER_EXISTS = "MEMBERSHIP_LATER_EXISTS";
    public static final String RETURN_WITHOUT_BREAK = "RETURN_WITHOUT_BREAK";
    public static final String OVERLAP = "MEMBERSHIP_OVERLAP";

    private MembershipRules() {
    }

    /**
     * What a change does: {@code close} ends on {@code closeTo} with {@code endReason}; {@code open} (id
     * {@code null}) is the new span. Either part may be absent.
     */
    public record Plan(MembershipSpan close, LocalDate closeTo, MembershipEndReason endReason, MembershipSpan open) {
    }

    /**
     * @param spans     the student's stored spans (any order)
     * @param groupId   target group of ENROLL, TRANSFER and RETURN; ignored by LEAVE and EXPEL
     * @param groupCode group code for messages («4КІ1»)
     * @throws BusinessRuleException (422) when the change contradicts the history
     */
    public static Plan plan(List<MembershipSpan> spans, MembershipAction action, UUID groupId, LocalDate date,
                            Function<UUID, String> groupCode) {
        Objects.requireNonNull(date, "date");
        List<MembershipSpan> sorted = sorted(spans);
        Optional<MembershipSpan> covering = spanOn(sorted, date);
        boolean later = sorted.stream().anyMatch(span -> span.validFrom().isAfter(date));
        return switch (action) {
            case ENROLL, RETURN -> {
                if (covering.isPresent()) {
                    throw new BusinessRuleException(ALREADY_STUDYING,
                            "На %s студент уже навчається в групі %s. Оформіть переведення.".formatted(
                                    UkrainianText.date(date), groupCode.apply(covering.get().groupId())));
                }
                requireNoLater(later, date);
                MembershipReason reason = MembershipReason.ENROLL;
                if (action == MembershipAction.RETURN) {
                    MembershipSpan previous = sorted.isEmpty() ? null : sorted.getLast();
                    if (previous == null || (previous.endReason() != MembershipEndReason.LEAVE
                            && previous.endReason() != MembershipEndReason.EXPEL)) {
                        throw new BusinessRuleException(RETURN_WITHOUT_BREAK,
                                "Поновити можна лише студента, який був в академвідпустці або відрахований.");
                    }
                    reason = MembershipReason.RETURN;
                }
                yield new Plan(null, null, null, open(groupId, date, null, reason, null));
            }
            case TRANSFER -> {
                MembershipSpan current = closable(covering, later, date);
                if (current.groupId().equals(groupId)) {
                    throw new BusinessRuleException(SAME_GROUP,
                            "Студент уже навчається в групі %s.".formatted(groupCode.apply(groupId)));
                }
                // нова група успадковує кінець попереднього періоду, якщо його вже було оформлено
                yield new Plan(current, date.minusDays(1), MembershipEndReason.TRANSFER,
                        open(groupId, date, current.validTo(), MembershipReason.TRANSFER, current.endReason()));
            }
            case LEAVE, EXPEL -> {
                MembershipSpan current = closable(covering, later, date);
                yield new Plan(current, date.minusDays(1), action == MembershipAction.LEAVE
                        ? MembershipEndReason.LEAVE : MembershipEndReason.EXPEL, null);
            }
        };
    }

    /** The span covering the date, if any. */
    public static Optional<MembershipSpan> spanOn(List<MembershipSpan> spans, LocalDate date) {
        return spans.stream().filter(span -> span.covers(date)).findFirst();
    }

    /** Derived status ({@link StudentStatus}). */
    public static StudentStatus statusOn(List<MembershipSpan> spans, LocalDate date) {
        if (spanOn(spans, date).isPresent()) {
            return StudentStatus.STUDYING;
        }
        Optional<MembershipSpan> previous = spans.stream()
                .filter(span -> span.validTo() != null && span.validTo().isBefore(date))
                .max(Comparator.comparing(MembershipSpan::validTo));
        if (previous.isEmpty()) {
            return StudentStatus.NOT_ENROLLED;
        }
        return switch (previous.get().endReason()) {
            case LEAVE -> StudentStatus.ACADEMIC_LEAVE;
            case EXPEL -> StudentStatus.EXPELLED;
            case GRADUATE -> StudentStatus.GRADUATED;
            case TRANSFER, PROMOTION -> StudentStatus.NOT_ENROLLED;
        };
    }

    /** Whether any two spans share a day. */
    public static boolean overlapping(List<MembershipSpan> spans) {
        List<MembershipSpan> sorted = sorted(spans);
        for (int i = 1; i < sorted.size(); i++) {
            MembershipSpan previous = sorted.get(i - 1);
            if (previous.validTo() == null || !previous.validTo().isBefore(sorted.get(i).validFrom())) {
                return true;
            }
        }
        return false;
    }

    /** The stored spans after the plan: closed span replaced, new span added. */
    public static List<MembershipSpan> apply(List<MembershipSpan> spans, Plan plan) {
        List<MembershipSpan> result = new ArrayList<>(spans.size() + 1);
        for (MembershipSpan span : spans) {
            if (plan.close() != null && Objects.equals(span.id(), plan.close().id())) {
                result.add(new MembershipSpan(span.id(), span.studentId(), span.groupId(), span.validFrom(),
                        plan.closeTo(), span.reason(), plan.endReason()));
            } else {
                result.add(span);
            }
        }
        if (plan.open() != null) {
            result.add(plan.open());
        }
        return result;
    }

    private static MembershipSpan closable(Optional<MembershipSpan> covering, boolean later, LocalDate date) {
        MembershipSpan current = covering.orElseThrow(() -> new BusinessRuleException(NOT_STUDYING,
                "На %s студент не навчається в жодній групі.".formatted(UkrainianText.date(date))));
        if (!current.validFrom().isBefore(date)) {
            throw new BusinessRuleException(TOO_EARLY,
                    "Студент навчається в групі з %s: дата зміни має бути пізнішою.".formatted(
                            UkrainianText.date(current.validFrom())));
        }
        requireNoLater(later, date);
        return current;
    }

    private static void requireNoLater(boolean later, LocalDate date) {
        if (later) {
            throw new BusinessRuleException(LATER_EXISTS,
                    "Після %s у студента вже є записи про навчання. Спершу виправте їх.".formatted(
                            UkrainianText.date(date)));
        }
    }

    private static MembershipSpan open(UUID groupId, LocalDate from, LocalDate to, MembershipReason reason,
                                       MembershipEndReason endReason) {
        return new MembershipSpan(null, null, groupId, from, to, reason, endReason);
    }

    private static List<MembershipSpan> sorted(List<MembershipSpan> spans) {
        return spans.stream().sorted(Comparator.comparing(MembershipSpan::validFrom)).toList();
    }
}
