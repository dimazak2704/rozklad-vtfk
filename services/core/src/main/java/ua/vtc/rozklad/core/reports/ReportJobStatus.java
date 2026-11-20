package ua.vtc.rozklad.core.reports;

/** Lifecycle of a document job: {@code PENDING → RUNNING → DONE | FAILED}; a synchronous report is stored as DONE. */
public enum ReportJobStatus {
    PENDING,
    RUNNING,
    DONE,
    FAILED;

    public boolean finished() {
        return this == DONE || this == FAILED;
    }
}
