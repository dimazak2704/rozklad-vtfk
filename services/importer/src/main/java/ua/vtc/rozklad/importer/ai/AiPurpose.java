package ua.vtc.rozklad.importer.ai;

/**
 * Why the model was called; stored with every usage row ({@code ck_ai_usage_purpose}). The import purposes read
 * documents of the dispatcher; the assist purposes (diploma, ROADMAP §5.7) answer core's masked requests through
 * {@code POST /api/import/ai/assist/{purpose}}, each described by one {@code ai/purpose/<X>Spec}.
 */
public enum AiPurpose {
    /** Order photo/scan → order rows (vision). */
    ORDER_DOCUMENT(Kind.IMPORT, true),
    /** Curriculum scan → per-semester rows (vision). */
    CURRICULUM(Kind.IMPORT, true),
    /** Discipline program text without a structure table → hours (text). */
    PROGRAM_HOURS(Kind.IMPORT, false),
    /** Free text of a teacher in the bot → absence (text, interactive: the bot waits). */
    ABSENCE_TEXT(Kind.INTERACTIVE, false),

    /** Column roles of a messy group list from masked cell shapes (1-6a). */
    STUDENT_LIST_LAYOUT(Kind.ASSIST, false),
    /** Topics with hours from a discipline programme section (2-1a). */
    PROGRAM_TOPICS(Kind.ASSIST, false),
    /** Columns of a Google Sheets journal matched to lessons from masked headers (3-5a). */
    SHEETS_COLUMN_ALIGN(Kind.ASSIST, false),
    /** A question in plain language turned into a structured query (3-7a). */
    NL_QUERY(Kind.ASSIST, false),
    /** Which catalogue report the admin asks for (4-3a). */
    REPORT_INTENT(Kind.ASSIST, false),
    /** The curator's weekly group pulse from suppressed aggregates (4-3b). */
    GROUP_SUMMARY(Kind.ASSIST, false),
    /** Drafts of comments and messages (3-7a). */
    TEXT_DRAFT(Kind.ASSIST, false),
    /** The narrative of the pedagogical council report from aggregates (4-3a). */
    PED_COUNCIL_NARRATIVE(Kind.ASSIST, false);

    private enum Kind {
        IMPORT, INTERACTIVE, ASSIST
    }

    private final Kind kind;
    private final boolean vision;

    AiPurpose(Kind kind, boolean vision) {
        this.kind = kind;
        this.vision = vision;
    }

    public boolean vision() {
        return vision;
    }

    /** A purpose of the assist API (core's masked requests), answered by the demo provider too. */
    public boolean assist() {
        return kind == Kind.ASSIST;
    }

    /**
     * Someone waits for the answer (the bot gives up after 20 s, core after 10 s): a short timeout and no retries.
     */
    public boolean interactive() {
        return kind != Kind.IMPORT;
    }
}
