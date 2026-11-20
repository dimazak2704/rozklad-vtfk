package ua.vtc.rozklad.core.reports;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ReportJobPageRepository extends JpaRepository<ReportJobPage, ReportJobPage.Key> {

    @Query("select p.png from ReportJobPage p where p.jobId = :jobId and p.page = :page")
    Optional<byte[]> findPng(@Param("jobId") UUID jobId, @Param("page") int page);

    /** Two previews of the same page at once both render it; the second insert is a no-op. */
    @Modifying
    @Query(value = """
            INSERT INTO report_job_page (job_id, page, png, created_at) VALUES (:jobId, :page, :png, :now)
            ON CONFLICT (job_id, page) DO NOTHING""", nativeQuery = true)
    int insertIfAbsent(@Param("jobId") UUID jobId, @Param("page") int page, @Param("png") byte[] png,
                       @Param("now") Instant now);
}
