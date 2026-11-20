package ua.vtc.rozklad.core.reports;

import jakarta.persistence.CollectionTable;
import jakarta.persistence.Column;
import jakarta.persistence.ElementCollection;
import jakarta.persistence.Embeddable;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.OrderColumn;
import jakarta.persistence.PostLoad;
import jakarta.persistence.PostPersist;
import jakarta.persistence.Table;
import jakarta.persistence.Transient;
import jakarta.persistence.Version;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import org.hibernate.annotations.ListIndexBase;
import org.springframework.data.domain.Persistable;

/**
 * Signatories printed at the end of every document of one report kind, in order («Заступник директора з навчальної
 * роботи ____ І. Прізвище»). The whole list is replaced at once; {@link #getVersion()} guards it (409 on a stale
 * PUT, ROADMAP §4.3.2).
 */
@Entity
@Table(name = "report_signatory_set")
public class ReportSignatorySet implements Persistable<String> {

    /** Longest title or name of a signatory. */
    public static final int MAX_TEXT = 200;
    /** Most signatories one document prints. */
    public static final int MAX_SIGNATORIES = 10;

    @Id
    @Column(name = "kind", nullable = false, updatable = false, length = 64)
    private String kind;

    @Version
    @Column(name = "version", nullable = false)
    private long version;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @Column(name = "updated_by", nullable = false, length = 100)
    private String updatedBy;

    @ElementCollection(fetch = FetchType.EAGER)
    @CollectionTable(name = "report_signatory", joinColumns = @JoinColumn(name = "kind"))
    @OrderColumn(name = "position")
    @ListIndexBase(1)
    private List<Line> lines = new ArrayList<>();

    @Transient
    private boolean persisted;

    protected ReportSignatorySet() {
    }

    public ReportSignatorySet(ReportKind kind, Instant now, String actor) {
        this.kind = kind.code();
        this.createdAt = now;
        this.updatedAt = now;
        this.updatedBy = actor;
    }

    /** Replaces the whole list (a new collection: the rows are rewritten in the new order). */
    public void replace(List<Line> newLines, Instant now, String actor) {
        if (newLines.size() > MAX_SIGNATORIES) {
            throw new IllegalArgumentException("At most " + MAX_SIGNATORIES + " signatories");
        }
        this.lines = new ArrayList<>(newLines);
        this.updatedAt = now;
        this.updatedBy = Objects.requireNonNull(actor, "actor");
    }

    @Override
    public String getId() {
        return kind;
    }

    @Override
    public boolean isNew() {
        return !persisted;
    }

    @PostLoad
    @PostPersist
    void markPersisted() {
        this.persisted = true;
    }

    public ReportKind getKind() {
        return ReportKind.of(kind);
    }

    public long getVersion() {
        return version;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public String getUpdatedBy() {
        return updatedBy;
    }

    public List<Line> getLines() {
        return List.copyOf(lines);
    }

    /** One signatory: position title («Куратор групи») and name («О. Петренко», may be empty). */
    @Embeddable
    public static class Line {

        @Column(name = "title", nullable = false, length = MAX_TEXT)
        private String title;

        @Column(name = "full_name", length = MAX_TEXT)
        private String fullName;

        protected Line() {
        }

        public Line(String title, String fullName) {
            if (title == null || title.isBlank()) {
                throw new IllegalArgumentException("A signatory needs a title");
            }
            this.title = title.strip();
            this.fullName = fullName == null || fullName.isBlank() ? null : fullName.strip();
        }

        public String getTitle() {
            return title;
        }

        public String getFullName() {
            return fullName;
        }

        @Override
        public boolean equals(Object other) {
            return other instanceof Line line && title.equals(line.title) && Objects.equals(fullName, line.fullName);
        }

        @Override
        public int hashCode() {
            return Objects.hash(title, fullName);
        }
    }
}
