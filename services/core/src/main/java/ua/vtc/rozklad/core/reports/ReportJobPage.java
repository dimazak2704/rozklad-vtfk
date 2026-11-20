package ua.vtc.rozklad.core.reports;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;
import java.io.Serializable;
import java.time.Instant;
import java.util.UUID;

/**
 * A rendered PNG of one page of a job's document, cached for the preview. Written only through
 * {@link ReportJobPageRepository#insertIfAbsent} and removed with its job.
 */
@Entity
@Table(name = "report_job_page")
@IdClass(ReportJobPage.Key.class)
public class ReportJobPage {

    @Id
    @Column(name = "job_id", nullable = false, updatable = false)
    private UUID jobId;

    @Id
    @Column(name = "page", nullable = false, updatable = false)
    private int page;

    @Column(name = "png", nullable = false, updatable = false)
    private byte[] png;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected ReportJobPage() {
    }

    public UUID getJobId() {
        return jobId;
    }

    public int getPage() {
        return page;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    /** Composite key {@code (job_id, page)}. */
    public record Key(UUID jobId, int page) implements Serializable {

        public Key() {
            this(null, 0);
        }
    }
}
