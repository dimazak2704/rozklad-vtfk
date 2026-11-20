package ua.vtc.rozklad.core.contingent;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * Студент. Has no status: the status on a date comes from the membership history
 * ({@link StudentStatus}). {@code recordBookNo} (номер залікової книжки) and {@code email} are optional
 * and unique (the e-mail case-insensitively); {@code accountId} links a future student account (phase 2).
 */
@Entity
@Table(name = "student")
public class Student extends BaseEntity {

    @Column(name = "last_name", nullable = false, length = 100)
    private String lastName;

    @Column(name = "first_name", nullable = false, length = 100)
    private String firstName;

    @Column(name = "middle_name", length = 100)
    private String middleName;

    @Column(name = "record_book_no", length = 32)
    private String recordBookNo;

    @Column(name = "email", length = 254)
    private String email;

    @Column(name = "account_id")
    private UUID accountId;

    @Column(name = "needs_review", nullable = false)
    private boolean needsReview;

    @Column(name = "note", length = 500)
    private String note;

    protected Student() {
    }

    public Student(String lastName, String firstName, String middleName) {
        setName(lastName, firstName, middleName);
    }

    public String getLastName() {
        return lastName;
    }

    public String getFirstName() {
        return firstName;
    }

    public String getMiddleName() {
        return middleName;
    }

    public final void setName(String lastName, String firstName, String middleName) {
        this.lastName = requireText(lastName, "lastName");
        this.firstName = requireText(firstName, "firstName");
        this.middleName = middleName == null || middleName.isBlank() ? null : middleName;
    }

    public String getRecordBookNo() {
        return recordBookNo;
    }

    public void setRecordBookNo(String recordBookNo) {
        this.recordBookNo = recordBookNo;
    }

    public String getEmail() {
        return email;
    }

    public void setEmail(String email) {
        this.email = email;
    }

    public UUID getAccountId() {
        return accountId;
    }

    public void setAccountId(UUID accountId) {
        this.accountId = accountId;
    }

    public boolean isNeedsReview() {
        return needsReview;
    }

    public void setNeedsReview(boolean needsReview) {
        this.needsReview = needsReview;
    }

    public String getNote() {
        return note;
    }

    public void setNote(String note) {
        this.note = note;
    }

    public StudentRef ref() {
        return new StudentRef(getId(), lastName, firstName, middleName);
    }

    private static String requireText(String value, String name) {
        Objects.requireNonNull(value, name);
        if (value.isBlank()) {
            throw new IllegalArgumentException(name + " must not be blank");
        }
        return value;
    }
}
