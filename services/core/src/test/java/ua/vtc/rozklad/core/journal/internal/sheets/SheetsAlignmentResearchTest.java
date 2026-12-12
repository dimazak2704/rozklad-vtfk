package ua.vtc.rozklad.core.journal.internal.sheets;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import ua.vtc.rozklad.core.journal.SheetsColumnAdvisor;
import ua.vtc.rozklad.core.journal.internal.sheets.ColumnAligner.Placement;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationModel.Slot;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationPlanner.Analysis;
import ua.vtc.rozklad.core.journal.internal.sheets.MigrationPlanner.Context;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetsFixtures.Journal;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetsFixtures.Mess;
import ua.vtc.rozklad.core.journal.internal.sheets.SheetsFixtures.Semester;

/**
 * The research metric of A-01 on synthetic semesters (no real journal): how many dated columns land on the right
 * lesson with the rules alone, with the timetable assignment, and with an AI step for what is left. The AI row uses
 * an oracle advisor that answers the truth for every column it is asked about: it is the ceiling of what the AI
 * step can add, not the model's accuracy (the live model is measured by the importer's eval, AI-EVAL.md). A column of
 * a cancelled pair counts as right when it stays unresolved. Student rows count as right when the sure match (exact
 * or normalised) is the true student; fuzzy rows are counted apart (they need the teacher). Some columns cannot be
 * placed from the sheet alone (one column on a day of two pairs when the teacher skipped one; a cancelled Saturday
 * pair next to a lesson the teacher never wrote down): those may be wrong, but only below {@link #SURE} confidence,
 * which the wizard shows as «перевірте».
 */
class SheetsAlignmentResearchTest {

    private static final Logger log = LoggerFactory.getLogger(SheetsAlignmentResearchTest.class);
    private static final LocalDate TODAY = LocalDate.of(2027, 1, 10);
    private static final int RUNS = 30;
    /** At or above this confidence the wizard shows a column as settled; below it asks the teacher to check. */
    private static final double SURE = 0.8;

    @Test
    void timetableAndAiStepsRaiseTheColumnAccuracy() {
        Score rules = new Score();
        Score timetable = new Score();
        Score ai = new Score();
        Score students = new Score();
        int fuzzy = 0;
        for (int run = 0; run < RUNS; run++) {
            Semester semester = SheetsFixtures.semester(run, 18 + run % 10);
            Mess mess = new Mess(1 + run % 4, run % 3, run % 5, run % 2 == 0, true, run % 4 == 3, run % 5 == 4);
            Journal journal = SheetsFixtures.journal(semester, mess, 1000L + run);
            SheetsWorkbook workbook = new SheetsWorkbookReader().read(journal.xlsx());
            Context context = semester.context(TODAY, Map.of());

            Analysis rulesOnly = MigrationPlanner.analyse(workbook, null, context, ColumnAligner.Mode.RULES_ONLY);
            Analysis withTimetable = MigrationPlanner.analyse(workbook, null, context,
                    ColumnAligner.Mode.WITH_TIMETABLE);
            List<Placement> withAi = MigrationPlanner.adviceRequest(withTimetable, context)
                    .map(request -> ColumnAligner.withAdvice(withTimetable.placements(),
                            oracle(request, journal, context.slots()), context.slots()))
                    .orElse(withTimetable.placements());

            score(rules, rulesOnly.placements(), journal);
            score(timetable, withTimetable.placements(), journal);
            score(ai, withAi, journal);
            for (StudentMatcher.Match match : withTimetable.matches()) {
                UUID truth = journal.rowTruth().get(match.row() + 1);
                if (truth == null) {
                    continue;
                }
                if (match.level() == StudentMatcher.Level.FUZZY) {
                    fuzzy++;
                }
                students.add(match.studentId() != null && match.level() != StudentMatcher.Level.FUZZY
                        && truth.equals(match.studentId()) || match.level() == StudentMatcher.Level.FUZZY
                        && truth.equals(match.studentId()));
            }
        }
        log.info("A-01 research on {} synthetic semesters: columns rules {} / +timetable {} / +AI ceiling {}; "
                        + "students {} (fuzzy to confirm: {})", RUNS, rules, timetable, ai, students, fuzzy);

        assertThat(timetable.accuracy()).isGreaterThan(rules.accuracy());
        assertThat(timetable.accuracy()).isGreaterThanOrEqualTo(0.97);
        assertThat(ai.accuracy()).isGreaterThanOrEqualTo(timetable.accuracy());
        assertThat(students.accuracy()).isGreaterThanOrEqualTo(0.99);
        // стовпець не на тій парі гірший за нерозпізнаний: помилятися дозволено лише з позначкою «перевірте»
        assertThat(rules.sureWrong + timetable.sureWrong + ai.sureWrong).isZero();
    }

    /**
     * The committed journals ({@code testdata/sheets}, written by {@link SheetsFixturesWriterTest}) still read as
     * their generator meant: every student row is found and no column lands on a wrong lesson with confidence.
     */
    @ParameterizedTest
    @CsvSource({"01-clean.xlsx, 0", "02-swaps-and-cancellations.xlsx, 1", "03-messy-names-month-band.xlsx, 2",
            "04-us-dates.xlsx, 3"})
    void theCommittedJournalsReadAsGenerated(String file, int variant) throws IOException {
        Semester semester = SheetsFixtures.semester(1, 20);
        Mess[] messes = {Mess.CLEAN, new Mess(3, 2, 2, false, false, false, false),
                new Mess(2, 1, 1, true, true, true, false), new Mess(1, 0, 0, false, false, false, true)};
        Journal truth = SheetsFixtures.journal(semester, messes[variant], variant + 1L);
        SheetsWorkbook workbook = new SheetsWorkbookReader().read(Files.readAllBytes(SheetsFixtures.DIR.resolve(file)));

        Analysis analysis = MigrationPlanner.analyse(workbook, null, semester.context(TODAY, Map.of()),
                ColumnAligner.Mode.WITH_TIMETABLE);

        Score columns = new Score();
        score(columns, analysis.placements(), truth);
        assertThat(columns.sureWrong).isZero();
        assertThat(columns.accuracy()).isGreaterThanOrEqualTo(0.9);
        assertThat(analysis.matches()).filteredOn(m -> truth.rowTruth().containsKey(m.row() + 1))
                .allSatisfy(m -> assertThat(m.studentId()).isEqualTo(truth.rowTruth().get(m.row() + 1)));
        if (variant == 0) {
            assertThat(columns.accuracy()).isEqualTo(1.0);
        }
    }

    /** Right, wrong (on another lesson) and unresolved dated columns. */
    private static final class Score {
        int right;
        int wrong;
        int sureWrong;
        int total;

        void add(boolean ok) {
            total++;
            if (ok) {
                right++;
            }
        }

        double accuracy() {
            return total == 0 ? 1 : (double) right / total;
        }

        @Override
        public String toString() {
            return "%.1f%% (%d/%d, wrong %d, of them confident %d)".formatted(accuracy() * 100, right, total, wrong,
                    sureWrong);
        }
    }

    private static void score(Score score, List<Placement> placements, Journal journal) {
        for (Placement placement : placements) {
            if (!journal.columnTruth().containsKey(placement.index())) {
                continue;
            }
            UUID truth = journal.columnTruth().get(placement.index());
            boolean placed = placement.placed();
            boolean ok = truth == null ? !placed : placed && truth.equals(placement.targetColumnId());
            if (placed && !Objects.equals(truth, placement.targetColumnId())) {
                score.wrong++;
                if (placement.confidence() >= SURE) {
                    score.sureWrong++;
                    log.info("confident miss: {} {} {} {}", placement.header(), placement.status(), placement.date(),
                            placement.confidence());
                }
            }
            score.add(ok);
        }
    }

    private static SheetsColumnAdvisor.Advice oracle(SheetsColumnAdvisor.Request request, Journal journal,
                                                     List<Slot> slots) {
        List<SheetsColumnAdvisor.ColumnAdvice> answers = new ArrayList<>();
        for (SheetsColumnAdvisor.ColumnSample column : request.columns()) {
            UUID truth = journal.columnTruth().get(column.index());
            Slot slot = slots.stream().filter(s -> s.contains(truth)).findFirst().orElse(null);
            answers.add(slot == null
                    ? new SheetsColumnAdvisor.ColumnAdvice(column.index(), SheetsColumnAdvisor.Kind.LESSON, null, null,
                    0.3)
                    : new SheetsColumnAdvisor.ColumnAdvice(column.index(), SheetsColumnAdvisor.Kind.LESSON,
                    slot.date(), slot.pair(), 0.8));
        }
        return new SheetsColumnAdvisor.Advice(false, answers, List.of());
    }
}
