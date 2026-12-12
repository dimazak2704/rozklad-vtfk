package ua.vtc.rozklad.core.journal;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * Клітинка журналу: the grade, the mark, the comment and the cell label of one student in one column. A grade and a
 * mark may stand together («5 в»). An empty cell is not stored: clearing the last value deletes the row. The scale of
 * the grade is checked by the service; {@code gradebookId} repeats the column's gradebook so a gradebook reads its
 * cells with one indexed query. The student sees the comment only when it is {@code commentPublic} (DEC-16); the flag
 * is never kept without a comment.
 */
@Entity
@Table(name = "journal_entry")
public class JournalEntry extends BaseEntity {

    @Column(name = "gradebook_id", nullable = false, updatable = false)
    private UUID gradebookId;

    @Column(name = "column_id", nullable = false, updatable = false)
    private UUID columnId;

    @Column(name = "student_id", nullable = false, updatable = false)
    private UUID studentId;

    @Column(name = "grade")
    private Short grade;

    @Column(name = "mark_id")
    private UUID markId;

    @Column(name = "comment", length = 500)
    private String comment;

    @Column(name = "comment_public", nullable = false)
    private boolean commentPublic;

    @Column(name = "label_id")
    private UUID labelId;

    @Column(name = "override_reason", length = 300)
    private String overrideReason;

    @Column(name = "updated_by", nullable = false, length = 100)
    private String updatedBy;

    protected JournalEntry() {
    }

    public JournalEntry(UUID gradebookId, UUID columnId, UUID studentId) {
        this.gradebookId = Objects.requireNonNull(gradebookId, "gradebookId");
        this.columnId = Objects.requireNonNull(columnId, "columnId");
        this.studentId = Objects.requireNonNull(studentId, "studentId");
    }

    public UUID getGradebookId() {
        return gradebookId;
    }

    public UUID getColumnId() {
        return columnId;
    }

    public UUID getStudentId() {
        return studentId;
    }

    public Integer getGrade() {
        return grade == null ? null : grade.intValue();
    }

    public UUID getMarkId() {
        return markId;
    }

    public String getComment() {
        return comment;
    }

    public boolean isCommentPublic() {
        return commentPublic;
    }

    public UUID getLabelId() {
        return labelId;
    }

    public String getOverrideReason() {
        return overrideReason;
    }

    public String getUpdatedBy() {
        return updatedBy;
    }

    /**
     * Replaces every value of the cell but the comment's visibility, which stays while there is a comment; at least
     * one of grade, mark, comment, label must be set.
     */
    public void set(Integer grade, UUID markId, String comment, UUID labelId, String overrideReason,
                    String updatedBy) {
        set(grade, markId, comment, commentPublic, labelId, overrideReason, updatedBy);
    }

    /**
     * Replaces every value of the cell; at least one of grade, mark, comment, label must be set. A public comment
     * needs a comment: without one the flag is not kept.
     */
    @SuppressWarnings("java:S107") // усі значення клітинки однією дією
    public void set(Integer grade, UUID markId, String comment, boolean commentPublic, UUID labelId,
                    String overrideReason, String updatedBy) {
        if (grade == null && markId == null && comment == null && labelId == null) {
            throw new IllegalArgumentException("an empty cell is deleted, not stored");
        }
        this.grade = grade == null ? null : grade.shortValue();
        this.markId = markId;
        this.comment = comment;
        this.commentPublic = commentPublic && comment != null;
        this.labelId = labelId;
        this.overrideReason = overrideReason;
        this.updatedBy = Objects.requireNonNull(updatedBy, "updatedBy");
    }
}
