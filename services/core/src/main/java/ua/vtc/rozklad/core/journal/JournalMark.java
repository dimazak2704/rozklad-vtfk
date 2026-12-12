package ua.vtc.rozklad.core.journal;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * Позначка журналу («н», «в», «на», власні позначки викладача). A college mark has no owner; a teacher's mark has
 * {@code ownerTeacherId}. {@code absence} marks count the pair's hours (or {@code absenceHours}) as missed;
 * {@code averageMode} says how the mark counts in an average. An {@code excused} absence mark («нп») counts its hours
 * as an excused absence (DEC-14); only an absence mark can be excused. Builtin marks are seeded by {@code V2_200} and
 * keep their code.
 */
@Entity
@Table(name = "journal_mark")
public class JournalMark extends BaseEntity {

    @Enumerated(EnumType.STRING)
    @Column(name = "scope", nullable = false, length = 16, updatable = false)
    private DictionaryScope scope;

    @Column(name = "owner_teacher_id", updatable = false)
    private UUID ownerTeacherId;

    @Column(name = "code", nullable = false, length = 8)
    private String code;

    @Column(name = "meaning", nullable = false, length = 200)
    private String meaning;

    @Column(name = "absence", nullable = false)
    private boolean absence;

    @Column(name = "absence_hours")
    private Short absenceHours;

    @Column(name = "excused", nullable = false)
    private boolean excused;

    @Enumerated(EnumType.STRING)
    @Column(name = "average_mode", nullable = false, length = 8)
    private MarkAverageMode averageMode = MarkAverageMode.IGNORE;

    @Column(name = "numeric_value", precision = 4, scale = 1)
    private BigDecimal numericValue;

    @Column(name = "color_token", length = 16)
    private String colorToken;

    @Column(name = "builtin", nullable = false, updatable = false)
    private boolean builtin;

    @Column(name = "active", nullable = false)
    private boolean active = true;

    @Column(name = "position", nullable = false)
    private int position;

    protected JournalMark() {
    }

    /** A college mark ({@code ownerTeacherId} null) or a teacher's own mark. */
    public JournalMark(UUID ownerTeacherId, String code, String meaning) {
        this.scope = ownerTeacherId == null ? DictionaryScope.COLLEGE : DictionaryScope.TEACHER;
        this.ownerTeacherId = ownerTeacherId;
        setCode(code);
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

    public String getCode() {
        return code;
    }

    public final void setCode(String code) {
        this.code = Objects.requireNonNull(code, "code");
    }

    public String getMeaning() {
        return meaning;
    }

    public final void setMeaning(String meaning) {
        this.meaning = Objects.requireNonNull(meaning, "meaning");
    }

    public boolean isAbsence() {
        return absence;
    }

    public Integer getAbsenceHours() {
        return absenceHours == null ? null : absenceHours.intValue();
    }

    /** {@code hours} null = the pair's hours; the hours and {@code excused} are cleared when it is not an absence. */
    public void setAbsence(boolean absence, Integer hours) {
        this.absence = absence;
        this.absenceHours = absence && hours != null ? hours.shortValue() : null;
        this.excused = absence && excused;
    }

    public boolean isExcused() {
        return excused;
    }

    /** An excused absence (DEC-14); only an absence mark can be excused. */
    public void setExcused(boolean excused) {
        if (excused && !absence) {
            throw new IllegalStateException("only an absence mark can be excused");
        }
        this.excused = excused;
    }

    public MarkAverageMode getAverageMode() {
        return averageMode;
    }

    public BigDecimal getNumericValue() {
        return numericValue;
    }

    /** {@code numericValue} is kept only for {@link MarkAverageMode#VALUE}. */
    public void setAverage(MarkAverageMode mode, BigDecimal numericValue) {
        this.averageMode = Objects.requireNonNull(mode, "mode");
        this.numericValue = mode == MarkAverageMode.VALUE ? Objects.requireNonNull(numericValue, "numericValue")
                : null;
    }

    public String getColorToken() {
        return colorToken;
    }

    public void setColorToken(String colorToken) {
        this.colorToken = colorToken;
    }

    public boolean isBuiltin() {
        return builtin;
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
