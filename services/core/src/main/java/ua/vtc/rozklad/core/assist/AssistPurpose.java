package ua.vtc.rozklad.core.assist;

/**
 * What an AI call is for: one switch per purpose ({@code assist_purpose_setting}, DEC-31) and one prompt in the
 * importer ({@code ai/purpose/<X>Spec}). The names are the importer's {@code AiPurpose} values and the last segment
 * of {@code POST /api/import/ai/assist/{purpose}}. Defaults follow DEC-10: purposes whose input is about the shape
 * of data (no student data at all) are on, purposes that read student aggregates or free text are off until the
 * college agrees.
 */
public enum AssistPurpose {

    /** Column layout of a messy group list (1-6a): masked cell shapes only. */
    STUDENT_LIST_LAYOUT(false, "Розпізнавання структури списку групи"),
    /** Topics from a discipline programme (2-1a). */
    PROGRAM_TOPICS(false, "Теми з робочої програми"),
    /** Columns of a Google Sheets journal against the timetable (3-5a): masked headers and statistics. */
    SHEETS_COLUMN_ALIGN(false, "Зіставлення стовпців журналу з Google Sheets"),
    /** Which report the admin asks for (4-3a): catalogue codes only. */
    REPORT_INTENT(false, "Пошук потрібного документа"),
    /** A question in plain language turned into a query (3-7a). */
    NL_QUERY(true, "Питання звичайною мовою"),
    /** The curator's weekly group pulse from aggregates (4-3b). */
    GROUP_SUMMARY(true, "Тижневий огляд групи для куратора"),
    /** Drafts of comments and messages (3-7a). */
    TEXT_DRAFT(true, "Чернетки коментарів і повідомлень"),
    /** The narrative part of the pedagogical council report (4-3a). */
    PED_COUNCIL_NARRATIVE(true, "Текст звіту для педради");

    private final boolean studentData;
    private final String title;

    AssistPurpose(boolean studentData, String title) {
        this.studentData = studentData;
        this.title = title;
    }

    /** {@code true} when the input is built from student aggregates or free text about students. */
    public boolean studentData() {
        return studentData;
    }

    /** DEC-10: on in production only when the input carries no student data. */
    public boolean defaultEnabled() {
        return !studentData;
    }

    /** Ukrainian name for the admin page. */
    public String title() {
        return title;
    }
}
