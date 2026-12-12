package ua.vtc.rozklad.core.journal;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * Запис про пару: what was done in one LESSON column (OWNER-FEEDBACK D-F3, J-02): the pair's topic, free text of at
 * most {@link #TOPIC_MAX} characters shown in the column header, and the topic of the gradebook's plan the pair
 * covered ({@code planItemId}; null when the topic is the teacher's own text or the plan topic was removed). The kind
 * and the hours of the pair are the column's ({@code lesson_kind}, {@code accounting.hoursPerPair}). The row has a
 * version: it is changed with optimistic locking.
 */
@Entity
@Table(name = "lesson_log")
public class LessonLog extends BaseEntity {

    public static final int TOPIC_MAX = 500;

    @Column(name = "gradebook_id", nullable = false, updatable = false)
    private UUID gradebookId;

    @Column(name = "column_id", nullable = false, updatable = false)
    private UUID columnId;

    @Column(name = "topic", length = TOPIC_MAX)
    private String topic;

    @Column(name = "plan_item_id")
    private UUID planItemId;

    @Column(name = "updated_by", nullable = false, length = 100)
    private String updatedBy;

    protected LessonLog() {
    }

    public LessonLog(UUID gradebookId, UUID columnId) {
        this.gradebookId = Objects.requireNonNull(gradebookId, "gradebookId");
        this.columnId = Objects.requireNonNull(columnId, "columnId");
    }

    /** Sets the topic ({@code null}: none) and drops the plan topic; {@code actor} is who the journal names. */
    public void write(String topic, String actor) {
        write(topic, null, actor);
    }

    /**
     * Sets the topic ({@code null}: none) and the plan topic the pair covered ({@code null}: none); {@code actor} is
     * who the journal names as the author.
     */
    public void write(String topic, UUID planItemId, String actor) {
        if (topic != null && (topic.isBlank() || topic.length() > TOPIC_MAX)) {
            throw new IllegalArgumentException("topic must be null or 1.." + TOPIC_MAX + " non-blank characters");
        }
        if (planItemId != null && topic == null) {
            throw new IllegalArgumentException("a pair without a topic covers no plan topic");
        }
        this.topic = topic;
        this.planItemId = planItemId;
        this.updatedBy = Objects.requireNonNull(actor, "actor");
    }

    public UUID getGradebookId() {
        return gradebookId;
    }

    public UUID getColumnId() {
        return columnId;
    }

    public String getTopic() {
        return topic;
    }

    public UUID getPlanItemId() {
        return planItemId;
    }

    public String getUpdatedBy() {
        return updatedBy;
    }
}
