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
 * Мітка журналу: a coloured tag on a student, a cell or a column. {@code meaning} is required, so every colour in
 * a gradebook has a legend. College labels have no owner; a teacher's label has {@code ownerTeacherId}. A student
 * sees a label in their own journal only when it is {@code visibleToStudent} (DEC-16).
 */
@Entity
@Table(name = "journal_label")
public class JournalLabel extends BaseEntity {

    @Enumerated(EnumType.STRING)
    @Column(name = "scope", nullable = false, length = 16, updatable = false)
    private DictionaryScope scope;

    @Column(name = "owner_teacher_id", updatable = false)
    private UUID ownerTeacherId;

    @Enumerated(EnumType.STRING)
    @Column(name = "target", nullable = false, length = 16)
    private LabelTarget target;

    @Column(name = "name", nullable = false, length = 60)
    private String name;

    @Column(name = "meaning", nullable = false, length = 300)
    private String meaning;

    @Column(name = "color_token", length = 16)
    private String colorToken;

    @Column(name = "visible_to_student", nullable = false)
    private boolean visibleToStudent;

    @Column(name = "active", nullable = false)
    private boolean active = true;

    @Column(name = "position", nullable = false)
    private int position;

    protected JournalLabel() {
    }

    /** A college label ({@code ownerTeacherId} null) or a teacher's own label. */
    public JournalLabel(UUID ownerTeacherId, LabelTarget target, String name, String meaning) {
        this.scope = ownerTeacherId == null ? DictionaryScope.COLLEGE : DictionaryScope.TEACHER;
        this.ownerTeacherId = ownerTeacherId;
        setTarget(target);
        setName(name);
        setMeaning(meaning);
    }

    public DictionaryScope getScope() {
        return scope;
    }

    public UUID getOwnerTeacherId() {
        return ownerTeacherId;
    }

    public boolean isOwnedBy(UUID teacherId) {
        return ownerTeacherId != null && ownerTeacherId.equals(teacherId);
    }

    public LabelTarget getTarget() {
        return target;
    }

    public final void setTarget(LabelTarget target) {
        this.target = Objects.requireNonNull(target, "target");
    }

    public String getName() {
        return name;
    }

    public final void setName(String name) {
        this.name = Objects.requireNonNull(name, "name");
    }

    public String getMeaning() {
        return meaning;
    }

    public final void setMeaning(String meaning) {
        this.meaning = Objects.requireNonNull(meaning, "meaning");
    }

    public String getColorToken() {
        return colorToken;
    }

    public void setColorToken(String colorToken) {
        this.colorToken = colorToken;
    }

    public boolean isVisibleToStudent() {
        return visibleToStudent;
    }

    public void setVisibleToStudent(boolean visibleToStudent) {
        this.visibleToStudent = visibleToStudent;
    }

    public boolean isActive() {
        return active;
    }

    public void setActive(boolean active) {
        this.active = active;
    }

    public int getPosition() {
        return position;
    }

    public void setPosition(int position) {
        this.position = position;
    }
}
