package ua.vtc.rozklad.core.journal;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import java.time.LocalDate;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/**
 * Стовпець журналу. A {@link ColumnKind#LESSON} column stands for one pair of the gradebook's discipline: its slot is
 * the date, the pair and the subgroup (0 = the whole group), and it keeps a snapshot of the lesson it came from
 * (origin, kind, teacher, online, change). The column sync keeps it linked to the current lesson; when the lesson is
 * deleted by a republication the link becomes null and the sync links it again by the slot. Other kinds are the
 * teacher's own columns with a title.
 */
@Entity
@Table(name = "journal_column")
public class JournalColumn extends BaseEntity {

    @Column(name = "gradebook_id", nullable = false, updatable = false)
    private UUID gradebookId;

    @Enumerated(EnumType.STRING)
    @Column(name = "kind", nullable = false, length = 16, updatable = false)
    private ColumnKind kind;

    @Column(name = "subgroup_number", nullable = false)
    private int subgroupNumber;

    @Column(name = "slot_date")
    private LocalDate slotDate;

    @Column(name = "slot_pair")
    private Integer slotPair;

    @Column(name = "lesson_id")
    private UUID lessonId;

    @Enumerated(EnumType.STRING)
    @Column(name = "lesson_origin", length = 16)
    private LessonOrigin lessonOrigin;

    @Enumerated(EnumType.STRING)
    @Column(name = "lesson_kind", length = 16)
    private LessonKind lessonKind;

    @Column(name = "teacher_id")
    private UUID teacherId;

    @Column(name = "online")
    private Boolean online;

    @Column(name = "change_id")
    private UUID changeId;

    @Enumerated(EnumType.STRING)
    @Column(name = "state", nullable = false, length = 16)
    private ColumnState state = ColumnState.ACTIVE;

    @Column(name = "moved_from_date")
    private LocalDate movedFromDate;

    @Column(name = "moved_from_pair")
    private Integer movedFromPair;

    @Column(name = "title", length = 100)
    private String title;

    @Column(name = "short_title", length = 20)
    private String shortTitle;

    @Column(name = "anchor_date")
    private LocalDate anchorDate;

    @Column(name = "position", nullable = false)
    private int position;

    @Column(name = "label_id")
    private UUID labelId;

    @Column(name = "counts_in_average", nullable = false)
    private boolean countsInAverage = true;

    /** A palette token that tints the whole column (OWNER-FEEDBACK §1.4); {@code null}: no colour. */
    @Column(name = "colour", length = 16)
    private String colour;

    /** What the colour means, for the legend under the grid (≤ 100); {@code null}: not explained. */
    @Column(name = "colour_meaning", length = 100)
    private String colourMeaning;

    protected JournalColumn() {
    }

    /** A LESSON column for the slot, linked to the lesson; its position is the pair number. */
    public static JournalColumn lesson(UUID gradebookId, LocalDate date, int pair, int subgroupNumber,
                                       LessonLink lesson) {
        JournalColumn column = new JournalColumn();
        column.gradebookId = Objects.requireNonNull(gradebookId, "gradebookId");
        column.kind = ColumnKind.LESSON;
        column.placeAt(date, pair, subgroupNumber);
        column.link(lesson);
        return column;
    }

    /**
     * The teacher's own column (a module, a test, a lab, …) standing at {@code anchorDate} after the pairs of that
     * day ({@code position} orders own columns of one date).
     */
    public static JournalColumn custom(UUID gradebookId, ColumnKind kind, int subgroupNumber, LocalDate anchorDate,
                                       int position) {
        if (kind == ColumnKind.LESSON) {
            throw new IllegalArgumentException("a LESSON column comes from the timetable");
        }
        if (subgroupNumber < 0) {
            throw new IllegalArgumentException("subgroup number must be >= 0");
        }
        JournalColumn column = new JournalColumn();
        column.gradebookId = Objects.requireNonNull(gradebookId, "gradebookId");
        column.kind = kind;
        column.subgroupNumber = subgroupNumber;
        column.anchorDate = Objects.requireNonNull(anchorDate, "anchorDate");
        column.position = position;
        return column;
    }

    /** Changes an own column: title, short title, date and order, subgroup, column label, whether it averages. */
    public void describe(String title, String shortTitle, LocalDate anchorDate, int position, int subgroupNumber,
                         UUID labelId, boolean countsInAverage) {
        if (kind == ColumnKind.LESSON) {
            throw new IllegalStateException("a LESSON column is described by its lesson");
        }
        if (title == null || title.isBlank()) {
            throw new IllegalArgumentException("an own column needs a title");
        }
        this.title = title;
        this.shortTitle = shortTitle;
        this.anchorDate = Objects.requireNonNull(anchorDate, "anchorDate");
        this.position = position;
        this.subgroupNumber = subgroupNumber;
        this.labelId = labelId;
        this.countsInAverage = countsInAverage;
    }

    /** The date the column stands at: the pair's date for LESSON, the anchor date for an own column. */
    public LocalDate date() {
        return kind == ColumnKind.LESSON ? slotDate : anchorDate;
    }

    /** A column made by a change of the schedule (a substitution, an extra pair): its teacher is a substitute. */
    public boolean fromChange() {
        return kind == ColumnKind.LESSON && changeId != null;
    }

    public UUID getGradebookId() {
        return gradebookId;
    }

    public ColumnKind getKind() {
        return kind;
    }

    public int getSubgroupNumber() {
        return subgroupNumber;
    }

    public LocalDate getSlotDate() {
        return slotDate;
    }

    public Integer getSlotPair() {
        return slotPair;
    }

    public UUID getLessonId() {
        return lessonId;
    }

    public LessonOrigin getLessonOrigin() {
        return lessonOrigin;
    }

    public LessonKind getLessonKind() {
        return lessonKind;
    }

    public UUID getTeacherId() {
        return teacherId;
    }

    public Boolean getOnline() {
        return online;
    }

    public UUID getChangeId() {
        return changeId;
    }

    /** The lesson snapshot of a LESSON column. */
    public LessonLink lessonLink() {
        return new LessonLink(lessonId, lessonOrigin, lessonKind, teacherId, Boolean.TRUE.equals(online), changeId);
    }

    /** Links the column to the lesson now in its slot and takes the lesson's snapshot. */
    public void link(LessonLink lesson) {
        requireLesson();
        Objects.requireNonNull(lesson, "lesson");
        this.lessonId = lesson.lessonId();
        this.lessonOrigin = Objects.requireNonNull(lesson.origin(), "origin");
        this.lessonKind = Objects.requireNonNull(lesson.kind(), "kind");
        this.teacherId = lesson.teacherId();
        this.online = lesson.online();
        this.changeId = lesson.changeId();
    }

    /** Moves the column with its data to another slot (a swapped or moved pair), remembering where it was. */
    public void moveTo(LocalDate date, int pair, int subgroupNumber) {
        requireLesson();
        this.movedFromDate = slotDate;
        this.movedFromPair = slotPair;
        placeAt(date, pair, subgroupNumber);
    }

    public ColumnState getState() {
        return state;
    }

    /** The pair is gone but the column holds entries: kept read-only. */
    public void orphan() {
        requireLesson();
        this.state = ColumnState.ORPHANED;
    }

    /** The pair is back: an orphaned column is active again; a hidden one stays hidden. */
    public void reactivate() {
        if (state == ColumnState.ORPHANED) {
            this.state = ColumnState.ACTIVE;
        }
    }

    public LocalDate getMovedFromDate() {
        return movedFromDate;
    }

    public Integer getMovedFromPair() {
        return movedFromPair;
    }

    public String getTitle() {
        return title;
    }

    public String getShortTitle() {
        return shortTitle;
    }

    public LocalDate getAnchorDate() {
        return anchorDate;
    }

    public int getPosition() {
        return position;
    }

    public UUID getLabelId() {
        return labelId;
    }

    public boolean isCountsInAverage() {
        return countsInAverage;
    }

    public String getColour() {
        return colour;
    }

    public String getColourMeaning() {
        return colourMeaning;
    }

    /**
     * Tints the column, any kind ({@code null} removes the colour and its meaning); the caller checks the token.
     * {@code meaning} is kept only with a colour.
     */
    public void paint(String colour, String meaning) {
        this.colour = colour;
        this.colourMeaning = colour == null ? null : meaning;
    }

    private void placeAt(LocalDate date, int pair, int subgroupNumber) {
        if (pair < 1 || pair > 8) {
            throw new IllegalArgumentException("pair must be 1..8");
        }
        if (subgroupNumber < 0) {
            throw new IllegalArgumentException("subgroup number must be >= 0");
        }
        this.slotDate = Objects.requireNonNull(date, "date");
        this.slotPair = pair;
        this.subgroupNumber = subgroupNumber;
        this.position = pair;
    }

    private void requireLesson() {
        if (kind != ColumnKind.LESSON) {
            throw new IllegalStateException("only a LESSON column follows a lesson");
        }
    }

    /**
     * Snapshot of the lesson a LESSON column is linked to. {@code lessonId} null: the lesson was deleted (a
     * republication) and the column waits to be linked again by its slot.
     */
    public record LessonLink(UUID lessonId, LessonOrigin origin, LessonKind kind, UUID teacherId, boolean online,
                             UUID changeId) {
    }
}
