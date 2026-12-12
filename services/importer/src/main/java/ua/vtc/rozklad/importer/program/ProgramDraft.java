package ua.vtc.rozklad.importer.program;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

/**
 * Hours of a discipline program (DOMAIN §11). Values are what the document says; nothing is
 * computed or "fixed" — inconsistencies become report warnings.
 *
 * @param disciplineName name from the title page in sentence case («Економіка та управління ІТ-проєктами»)
 * @param semester       semester printed in the program — informational only, it is often outdated
 * @param source         where the hours come from: the structure table, PDF text or the AI fallback
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ProgramDraft(String disciplineName, String disciplineRaw, String cycleCommission, Hours hours,
                           Integer semester, Double hoursPerWeek, Double credits, Source source, String location,
                           List<Topic> topics, Source topicsSource) {

    /** A draft without topics (drafts stored before J-02 read the same way). */
    public ProgramDraft(String disciplineName, String disciplineRaw, String cycleCommission, Hours hours,
                        Integer semester, Double hoursPerWeek, Double credits, Source source, String location) {
        this(disciplineName, disciplineRaw, cycleCommission, hours, semester, hoursPerWeek, credits, source, location,
                null, null);
    }

    /** The topics of the thematic plan ({@code null} in drafts stored before J-02: none). */
    public List<Topic> topicsOrEmpty() {
        return topics == null ? List.of() : topics;
    }

    /**
     * A topic of the program's thematic plan with the hours of one kind of classes (J-02); a row with lectures and
     * labs becomes two topics. {@code kind}: LECTURE, PRACTICE, LAB, SEMINAR or OTHER.
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Topic(String section, String title, String kind, int hours) {
    }

    public enum Source {
        TABLE, PDF_TEXT, AI
    }

    /** Totals of the structure table; {@code null} = the cell is empty or «-». */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Hours(Integer total, Integer classroom, Integer selfStudy, Integer lectures, Integer practice,
                        Integer labs, Integer seminars, Integer consultations, boolean exam, boolean credit) {

        /** Lectures + practice + labs + seminars (empty cells count as 0). */
        public int classroomSum() {
            return value(lectures) + value(practice) + value(labs) + value(seminars);
        }

        static int value(Integer hours) {
            return hours == null ? 0 : hours;
        }
    }
}
