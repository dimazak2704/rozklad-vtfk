package ua.vtc.rozklad.core.journal;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * Запис про пару: what was done in one LESSON column (OWNER-FEEDBACK D-F3). For now only the pair's topic, free
 * text of at most {@link #TOPIC_MAX} characters; lane 2-1a extends this table with the kind, the hours and the
 * program topic. The row has a version: the topic is changed with optimistic locking.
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

    @Column(name = "updated_by", nullable = false, length = 100)
    private String updatedBy;

    protected LessonLog() {
    }

    public LessonLog(UUID gradebookId, UUID columnId) {
        this.gradebookId = Objects.requireNonNull(gradebookId, "gradebookId");
        this.columnId = Objects.requireNonNull(columnId, "columnId");
    }

    /** Sets the topic ({@code null}: none); {@code actor} is who the journal names as the author. */
    public void write(String topic, String actor) {
        if (topic != null && (topic.isBlank() || topic.length() > TOPIC_MAX)) {
            throw new IllegalArgumentException("topic must be null or 1.." + TOPIC_MAX + " non-blank characters");
        }
        this.topic = topic;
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

    public String getUpdatedBy() {
        return updatedBy;
    }
}
