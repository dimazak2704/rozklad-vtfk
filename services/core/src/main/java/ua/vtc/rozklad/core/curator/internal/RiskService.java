package ua.vtc.rozklad.core.curator.internal;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.GroupMember;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.curator.AbsenceLevel;
import ua.vtc.rozklad.core.curator.CuratorNoteRepository;
import ua.vtc.rozklad.core.curator.CuratorRules;
import ua.vtc.rozklad.core.curator.RiskParameters;
import ua.vtc.rozklad.core.curator.RiskRules;
import ua.vtc.rozklad.core.curator.RiskRules.Reason;
import ua.vtc.rozklad.core.curator.RiskRules.Rule;
import ua.vtc.rozklad.core.curator.internal.CuratorAccess.GroupAccess;
import ua.vtc.rozklad.core.curator.internal.CuratorAccess.GroupContext;
import ua.vtc.rozklad.core.curator.internal.CuratorAccess.SemesterRef;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.DisciplineDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.RiskDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.GroupRisksDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.LabelChipDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.RiskReasonDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.RiskRulesDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.RulesDraft;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.RulesPreviewDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.StudentRiskDto;
import ua.vtc.rozklad.core.curator.internal.CuratorReadService.Standing;
import ua.vtc.rozklad.core.journal.JournalStudentLabels;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * The curator's risk list (C-06): every student of the group with the {@link RiskRules} reasons that fire under the
 * rule set, and the admin's live count of the rules being edited across all active groups. Absences are the
 * student's hours in the group's gradebooks (as on the overview); grades are the journal's aggregates converted to
 * five points. Debts are not known before lane 4-2a: the DEBTS rule is skipped and {@code debtsKnown} is false.
 */
@Service
public class RiskService {

    /** Debts arrive with the statement and debts lane (4-2a); until then the DEBTS rule cannot fire. */
    static final boolean DEBTS_KNOWN = false;

    private final CuratorAccess access;
    private final CuratorReadService reads;
    private final GradeSummaries grades;
    private final ContingentQueries contingent;
    private final JournalStudentLabels labels;
    private final CuratorNoteRepository notes;
    private final Clock clock;

    RiskService(CuratorAccess access, CuratorReadService reads, GradeSummaries grades, ContingentQueries contingent,
                JournalStudentLabels labels, CuratorNoteRepository notes, Clock clock) {
        this.access = access;
        this.reads = reads;
        this.grades = grades;
        this.contingent = contingent;
        this.labels = labels;
        this.notes = notes;
        this.clock = clock;
    }

    /** The group's students with their reasons, in roster order; see {@link GroupRisksDto}. */
    @Transactional(readOnly = true)
    public CuratorReadService.Etagged<GroupRisksDto> risks(UUID groupId, UUID semesterId, CurrentUser user) {
        GroupContext context = access.groupContext(groupId, semesterId, user);
        SemesterRef semester = context.semester();
        CuratorRules rules = context.rules();
        LocalDate asOf = CuratorReadService.asOf(semester, LocalDate.now(clock));
        List<GroupMember> members = contingent.members(groupId, semester.startsOn(), semester.endsOn());
        Map<UUID, StudentRef> roster = roster(members);
        Set<UUID> active = activeOn(members, asOf);

        Map<UUID, Standing> standings = reads.standings(groupId, semester, asOf, roster.keySet(), rules);
        GradeSummaries.Summary summary = roster.isEmpty() ? null : grades.of(groupId, semester.id(), false);
        Map<UUID, List<LabelChipDto>> chips = new HashMap<>();
        Map<UUID, Integer> noteCounts = new HashMap<>();
        if (!roster.isEmpty()) {
            labels.ofGroup(groupId, semester.startsOn(), semester.endsOn()).forEach(label ->
                    chips.computeIfAbsent(label.studentId(), id -> new ArrayList<>()).add(new LabelChipDto(
                            label.id(), label.labelId(), label.name(), label.colorToken(), label.groupWide())));
            for (Object[] row : notes.countByStudent(groupId)) {
                noteCounts.put((UUID) row[0], ((Number) row[1]).intValue());
            }
        }

        Map<Rule, Integer> byRule = emptyByRule();
        List<StudentRiskDto> rows = new ArrayList<>(roster.size());
        int atRisk = 0;
        for (StudentRef student : roster.values()) {
            Standing standing = standings.getOrDefault(student.id(), Standing.NONE);
            List<Reason> reasons = RiskRules.evaluate(rules, new RiskRules.Input(summary.riskInput(student.id()),
                    standing.level(), standing.measured(), null));
            if (!reasons.isEmpty()) {
                atRisk++;
                countRules(byRule, reasons);
            }
            rows.add(new StudentRiskDto(CuratorReadService.student(student), active.contains(student.id()),
                    !reasons.isEmpty(), reasons(reasons, summary), standing.measured(), standing.level(),
                    noteCounts.getOrDefault(student.id(), 0), List.copyOf(chips.getOrDefault(student.id(),
                    List.of()))));
        }
        GroupRisksDto body = new GroupRisksDto(CuratorReadService.group(context.group()),
                CuratorReadService.semester(semester), asOf, rulesDto(rules), roster.size(), atRisk, byRule,
                List.copyOf(rows));
        return CuratorReadService.Etagged.of(body);
    }

    /**
     * The live count of the rule editor: students of the active groups the draft rules put at risk in the active
     * semester. Nothing is saved. A fixed number of statements per active group (its roster; with students also
     * its absences, excuses and grade aggregates), plus the semester, the groups and, when a gradebook needs it, the
     * conversion table.
     *
     * @throws FieldValidationException the critical threshold does not exceed the warning one
     */
    @Transactional(readOnly = true)
    public RulesPreviewDto preview(RulesDraft draft, CurrentUser admin) {
        CuratorRules rules = rules(draft);
        CuratorAccess.Context context = access.context(null);
        SemesterRef semester = context.semester();
        LocalDate asOf = CuratorReadService.asOf(semester, LocalDate.now(clock));
        Map<Rule, Integer> byRule = emptyByRule();
        int groups = 0;
        int students = 0;
        int atRisk = 0;
        for (GroupAccess group : access.groups(admin)) {
            groups++;
            Map<UUID, StudentRef> roster = roster(contingent.members(group.id(), semester.startsOn(),
                    semester.endsOn()));
            if (roster.isEmpty()) {
                continue;
            }
            Map<UUID, Standing> standings = reads.standings(group.id(), semester, asOf, roster.keySet(), rules);
            GradeSummaries.Summary summary = grades.of(group.id(), semester.id(), false, false);
            for (UUID student : roster.keySet()) {
                students++;
                Standing standing = standings.getOrDefault(student, Standing.NONE);
                List<Reason> reasons = RiskRules.evaluate(rules, new RiskRules.Input(summary.riskInput(student),
                        standing.level(), standing.measured(), null));
                if (!reasons.isEmpty()) {
                    atRisk++;
                    countRules(byRule, reasons);
                }
            }
        }
        return new RulesPreviewDto(CuratorReadService.semester(semester), asOf, groups, students, atRisk, byRule,
                DEBTS_KNOWN);
    }

    // ------------------------------------------------------------------ shared with the card

    static RiskRulesDto rulesDto(CuratorRules rules) {
        RiskParameters risk = rules.risk();
        return new RiskRulesDto(rules.version(), CuratorReadService.thresholds(rules),
                new RiskDto(risk.twosMin(), risk.notCertifiedMin(), risk.averageBelow(), risk.absenceLevel(),
                        risk.debtsMin()), DEBTS_KNOWN);
    }

    static List<RiskReasonDto> reasons(List<Reason> reasons, GradeSummaries.Summary summary) {
        return reasons.stream().map(reason -> {
            DisciplineDto discipline = reason.disciplineId() == null ? null
                    : summary.discipline(reason.disciplineId());
            return new RiskReasonDto(reason.rule(), discipline, reason.value(), reason.threshold(),
                    text(reason, discipline));
        }).toList();
    }

    /** The Ukrainian sentence of a reason. */
    static String text(Reason reason, DisciplineDto discipline) {
        String prefix = discipline == null ? "" : discipline.shortName() + ": ";
        int value = reason.value().intValue();
        String threshold = number(reason.threshold());
        return switch (reason.rule()) {
            case TWOS -> prefix + value + " " + plural(value, "незадовільна оцінка", "незадовільні оцінки",
                    "незадовільних оцінок") + " (поріг — " + threshold + ")";
            case NOT_CERTIFIED -> prefix + value + " × «на» (поріг — " + threshold + ")";
            case AVERAGE -> prefix + "середній бал " + decimal(reason.value()) + " — нижче "
                    + decimal(reason.threshold());
            case ABSENCES -> "Пропуски без поважної причини: " + value + " год (поріг — " + threshold + " год)";
            case DEBTS -> "Академічні заборгованості: " + value + " (поріг — " + threshold + ")";
        };
    }

    static String plural(int n, String one, String few, String many) {
        int lastTwo = Math.abs(n) % 100;
        int last = lastTwo % 10;
        if (last == 1 && lastTwo != 11) {
            return one;
        }
        if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) {
            return few;
        }
        return many;
    }

    private static String number(BigDecimal value) {
        return value.stripTrailingZeros().toPlainString().replace('.', ',');
    }

    private static String decimal(BigDecimal value) {
        return value.setScale(2, RoundingMode.HALF_UP).toPlainString().replace('.', ',');
    }

    // ------------------------------------------------------------------ helpers

    private static CuratorRules rules(RulesDraft draft) {
        if (draft.absenceCriticalHours() <= draft.absenceWarnHours()) {
            throw FieldValidationException.of("absenceCriticalHours", "Другий поріг має бути більшим за перший.");
        }
        if (draft.risk().absenceLevel() == AbsenceLevel.NONE) {
            throw FieldValidationException.of("risk.absenceLevel",
                    "Оберіть перший (WARN) або другий (CRITICAL) поріг.");
        }
        RiskDto risk = draft.risk();
        return new CuratorRules(0, draft.absenceWarnHours(), draft.absenceCriticalHours(), draft.thresholdScope(),
                new RiskParameters(risk.twosMin(), risk.notCertifiedMin(),
                        risk.averageBelow().setScale(2, RoundingMode.HALF_UP), risk.absenceLevel(),
                        risk.debtsMin()));
    }

    private static Map<Rule, Integer> emptyByRule() {
        Map<Rule, Integer> byRule = new EnumMap<>(Rule.class);
        for (Rule rule : Rule.values()) {
            byRule.put(rule, 0);
        }
        return byRule;
    }

    /** Counts each rule once per student. */
    private static void countRules(Map<Rule, Integer> byRule, List<Reason> reasons) {
        reasons.stream().map(Reason::rule).distinct().forEach(rule -> byRule.merge(rule, 1, Integer::sum));
    }

    static Map<UUID, StudentRef> roster(List<GroupMember> members) {
        Map<UUID, StudentRef> roster = new LinkedHashMap<>();
        members.stream().map(GroupMember::student).sorted(StudentRef.ROSTER_ORDER)
                .forEach(student -> roster.putIfAbsent(student.id(), student));
        return roster;
    }

    static Set<UUID> activeOn(List<GroupMember> members, LocalDate asOf) {
        Set<UUID> active = new java.util.HashSet<>();
        members.stream().filter(member -> member.covers(asOf)).forEach(member -> active.add(member.student().id()));
        return active;
    }
}
