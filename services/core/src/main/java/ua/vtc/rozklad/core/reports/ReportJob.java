package ua.vtc.rozklad.core.reports;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * One generated document (DEC-42): who asked for which report with which parameters, its status, and when done
 * the file itself ({@code bytea}, at most 20 MB) until {@link #getExpiresAt()} (7 days). Status reads go through
 * {@link ReportJobView} so the bytes are loaded only for a download.
 */
@Entity
@Table(name = "report_job")
public class ReportJob extends BaseEntity {

    /** The largest file a job keeps (20 MB, the upload limit of the converter). */
    public static final int MAX_FILE_BYTES = 20 * 1024 * 1024;
    public static final int MAX_ERROR_MESSAGE = 500;
    private static final int MAX_NAME = 100;

    @Column(name = "kind", nullable = false, updatable = false, length = 64)
    private String kind;

    @Enumerated(EnumType.STRING)
    @Column(name = "format", nullable = false, updatable = false, length = 8)
    private ReportFormat format;

    @Enumerated(EnumType.STRING)
    @Column(name = "channel", nullable = false, updatable = false, length = 16)
    private ReportChannel channel;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 16)
    private ReportJobStatus status;

    @Column(name = "requested_by", nullable = false, updatable = false)
    private UUID requestedBy;

    @Column(name = "requested_by_name", nullable = false, updatable = false, length = MAX_NAME)
    private String requestedByName;

    @Enumerated(EnumType.STRING)
    @Column(name = "target_scope", nullable = false, updatable = false, length = 16)
    private ReportScope targetScope;

    @Column(name = "target_id", updatable = false)
    private UUID targetId;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "params", nullable = false, updatable = false, columnDefinition = "jsonb")
    private Map<String, String> params;

    @Column(name = "data_revision", length = 64)
    private String dataRevision;

    @Column(name = "file_name", length = 200)
    private String fileName;

    @Column(name = "media_type", length = 128)
    private String mediaType;

    @Column(name = "size_bytes")
    private Integer sizeBytes;

    @Column(name = "page_count")
    private Integer pageCount;

    @Column(name = "file")
    private byte[] file;

    @Column(name = "source_file")
    private byte[] sourceFile;

    @Column(name = "error_code", length = 64)
    private String errorCode;

    @Column(name = "error_message", length = MAX_ERROR_MESSAGE)
    private String errorMessage;

    @Column(name = "started_at")
    private Instant startedAt;

    @Column(name = "finished_at")
    private Instant finishedAt;

    @Column(name = "expires_at", nullable = false)
    private Instant expiresAt;

    protected ReportJob() {
    }

    /** A job waiting for a worker; {@code expiresAt} is when retention removes it. */
    public static ReportJob pending(ReportKind kind, ReportFormat format, ReportContext context, ReportTarget target,
                                    ReportParams params, Instant expiresAt) {
        ReportJob job = new ReportJob();
        job.kind = kind.code();
        job.format = Objects.requireNonNull(format, "format");
        job.channel = context.channel();
        job.status = ReportJobStatus.PENDING;
        job.requestedBy = context.accountId();
        job.requestedByName = context.username().length() > MAX_NAME ? context.username().substring(0, MAX_NAME)
                : context.username();
        job.targetScope = target.scope();
        job.targetId = target.id();
        job.params = new LinkedHashMap<>(params.asMap());
        job.expiresAt = Objects.requireNonNull(expiresAt, "expiresAt");
        return job;
    }

    public void start(Instant now) {
        if (status != ReportJobStatus.PENDING) {
            throw new IllegalStateException("Job " + getId() + " is " + status + ", expected PENDING");
        }
        status = ReportJobStatus.RUNNING;
        startedAt = now;
    }

    /**
     * Stores the finished file.
     *
     * @param source the DOCX/XLSX a PDF was converted from (kept for the page preview), otherwise {@code null}
     * @param pages  page count when known (a PDF), otherwise {@code null}
     */
    public void complete(String name, byte[] content, byte[] source, Integer pages, String revision, Instant now) {
        if (status.finished()) {
            throw new IllegalStateException("Job " + getId() + " is already " + status);
        }
        Objects.requireNonNull(content, "content");
        if (content.length > MAX_FILE_BYTES || (source != null && source.length > MAX_FILE_BYTES)) {
            throw new IllegalArgumentException("A stored document is at most " + MAX_FILE_BYTES + " bytes");
        }
        status = ReportJobStatus.DONE;
        fileName = Objects.requireNonNull(name, "name");
        mediaType = format.mediaType();
        file = content;
        sourceFile = source;
        sizeBytes = content.length;
        pageCount = pages;
        dataRevision = revision;
        if (startedAt == null) {
            startedAt = now;
        }
        finishedAt = now;
        errorCode = null;
        errorMessage = null;
    }

    /** Ends the job with a stable code and a Ukrainian message for the user (no data, no stack trace). */
    public void fail(String code, String message, Instant now) {
        if (status.finished()) {
            throw new IllegalStateException("Job " + getId() + " is already " + status);
        }
        status = ReportJobStatus.FAILED;
        errorCode = Objects.requireNonNull(code, "code");
        String text = Objects.requireNonNull(message, "message");
        errorMessage = text.length() > MAX_ERROR_MESSAGE ? text.substring(0, MAX_ERROR_MESSAGE) : text;
        finishedAt = now;
    }

    public ReportKind getKind() {
        return ReportKind.of(kind);
    }

    public ReportFormat getFormat() {
        return format;
    }

    public ReportChannel getChannel() {
        return channel;
    }

    public ReportJobStatus getStatus() {
        return status;
    }

    public UUID getRequestedBy() {
        return requestedBy;
    }

    public String getRequestedByName() {
        return requestedByName;
    }

    public ReportTarget getTarget() {
        return new ReportTarget(targetScope, targetId);
    }

    public Map<String, String> getParams() {
        return Map.copyOf(params);
    }

    public String getDataRevision() {
        return dataRevision;
    }

    public String getFileName() {
        return fileName;
    }

    public Integer getPageCount() {
        return pageCount;
    }

    public String getErrorCode() {
        return errorCode;
    }

    public String getErrorMessage() {
        return errorMessage;
    }

    public Instant getStartedAt() {
        return startedAt;
    }

    public Instant getFinishedAt() {
        return finishedAt;
    }

    public Instant getExpiresAt() {
        return expiresAt;
    }
}
