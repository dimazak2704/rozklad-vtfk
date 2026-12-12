package ua.vtc.rozklad.core.journal;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * One topic of a topic plan (J-02): a title with the hours of one kind of classes, in a section of the program. It
 * belongs either to a gradebook (the teacher's plan, ordered by {@code position}) or to a discipline (the topics the
 * importer read from the discipline's program; a teacher copies them into a plan). A gradebook's whole plan is
 * changed under {@code gradebook.topic_plan_version}, not under this row's version.
 */
@Entity
@Table(name = "topic_plan_item")
public class TopicPlanItem extends BaseEntity {

    public static final int TITLE_MAX = 500;
    public static final int SECTION_MAX = 200;
    public static final int HOURS_MAX = 200;

    @Column(name = "gradebook_id", updatable = false)
    private UUID gradebookId;

    @Column(name = "discipline_id", updatable = false)
    private UUID disciplineId;

    @Column(name = "position", nullable = false)
    private int position;

    @Column(name = "section", length = SECTION_MAX)
    private String section;

    @Column(name = "title", nullable = false, length = TITLE_MAX)
    private String title;

    @Enumerated(EnumType.STRING)
    @Column(name = "lesson_kind", nullable = false, length = 16)
    private TopicKind kind;

    @Column(name = "hours", nullable = false)
    private int hours;

    @Enumerated(EnumType.STRING)
    @Column(name = "source", nullable = false, length = 16, updatable = false)
    private TopicSource source;

    protected TopicPlanItem() {
    }

    private TopicPlanItem(UUID gradebookId, UUID disciplineId, TopicSource source) {
        this.gradebookId = gradebookId;
        this.disciplineId = disciplineId;
        this.source = Objects.requireNonNull(source, "source");
    }

    /** A topic of a gradebook's plan. */
    public static TopicPlanItem ofGradebook(UUID gradebookId, TopicSource source) {
        return new TopicPlanItem(Objects.requireNonNull(gradebookId, "gradebookId"), null, source);
    }

    /** A topic of a discipline's program. */
    public static TopicPlanItem ofDiscipline(UUID disciplineId) {
        return new TopicPlanItem(null, Objects.requireNonNull(disciplineId, "disciplineId"), TopicSource.PROGRAM);
    }

    /** Sets the topic's content and place; values are checked by the callers' validation. */
    public void describe(int position, String section, String title, TopicKind kind, int hours) {
        if (position < 0) {
            throw new IllegalArgumentException("position must not be negative");
        }
        if (title == null || title.isBlank() || title.length() > TITLE_MAX) {
            throw new IllegalArgumentException("title must be 1.." + TITLE_MAX + " non-blank characters");
        }
        if (section != null && (section.isBlank() || section.length() > SECTION_MAX)) {
            throw new IllegalArgumentException("section must be null or 1.." + SECTION_MAX + " characters");
        }
        if (hours < 1 || hours > HOURS_MAX) {
            throw new IllegalArgumentException("hours must be 1.." + HOURS_MAX);
        }
        this.position = position;
        this.section = section;
        this.title = title;
        this.kind = Objects.requireNonNull(kind, "kind");
        this.hours = hours;
    }

    public UUID getGradebookId() {
        return gradebookId;
    }

    public UUID getDisciplineId() {
        return disciplineId;
    }

    public int getPosition() {
        return position;
    }

    public String getSection() {
        return section;
    }

    public String getTitle() {
        return title;
    }

    public TopicKind getKind() {
        return kind;
    }

    public int getHours() {
        return hours;
    }

    public TopicSource getSource() {
        return source;
    }
}
