package ua.vtc.rozklad.core.curator;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * A curator's private note about a student ({@code curator_note}, V2_402, C-05). It follows the group it was written
 * in (DEC-22): the group's current curator and the admin read and change it, the group's other teachers never see
 * it. The body is personal: never logged.
 */
@Entity
@Table(name = "curator_note")
public class CuratorNote extends BaseEntity {

    public static final int BODY_MAX = 2000;

    @Column(name = "student_id", nullable = false, updatable = false)
    private UUID studentId;

    @Column(name = "group_id", nullable = false, updatable = false)
    private UUID groupId;

    @Column(name = "body", nullable = false, length = BODY_MAX)
    private String body;

    @Column(name = "author_account_id", updatable = false)
    private UUID authorAccountId;

    @Column(name = "created_by", nullable = false, length = 100, updatable = false)
    private String createdBy;

    @Column(name = "updated_by", nullable = false, length = 100)
    private String updatedBy;

    protected CuratorNote() {
    }

    public CuratorNote(UUID studentId, UUID groupId, String body, UUID authorAccountId, String author) {
        this.studentId = Objects.requireNonNull(studentId, "studentId");
        this.groupId = Objects.requireNonNull(groupId, "groupId");
        this.authorAccountId = authorAccountId;
        this.createdBy = Objects.requireNonNull(author, "author");
        change(body, author);
    }

    public final void change(String body, String author) {
        Objects.requireNonNull(body, "body");
        if (body.isBlank() || body.length() > BODY_MAX) {
            throw new IllegalArgumentException("A note is 1.." + BODY_MAX + " characters");
        }
        this.body = body;
        this.updatedBy = Objects.requireNonNull(author, "author");
    }

    public UUID getStudentId() {
        return studentId;
    }

    public UUID getGroupId() {
        return groupId;
    }

    public String getBody() {
        return body;
    }

    public UUID getAuthorAccountId() {
        return authorAccountId;
    }

    public String getCreatedBy() {
        return createdBy;
    }

    public String getUpdatedBy() {
        return updatedBy;
    }

    @Override
    public String toString() {
        // без тексту: нотатка особиста і не потрапляє в журнали
        return "CuratorNote[" + getId() + ", student " + studentId + ", group " + groupId + "]";
    }
}
