package ua.vtc.rozklad.core.reports;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ReportJobRepository extends JpaRepository<ReportJob, UUID> {

    /** The job without its bytes; one statement. */
    @Query("""
            select new ua.vtc.rozklad.core.reports.ReportJobView(j.id, j.kind, j.format, j.channel, j.status,
                j.requestedBy, j.targetScope, j.targetId, j.dataRevision, j.fileName, j.mediaType, j.sizeBytes,
                j.pageCount, case when j.sourceFile is null then false else true end, j.errorCode, j.errorMessage,
                j.createdAt, j.startedAt, j.finishedAt, j.expiresAt)
            from ReportJob j where j.id = :id""")
    Optional<ReportJobView> findView(@Param("id") UUID id);

    @Query("select j.file from ReportJob j where j.id = :id")
    Optional<byte[]> findFile(@Param("id") UUID id);

    /** The file a preview is rendered from: the PDF's DOCX/XLSX source, otherwise the file itself. */
    @Query("select coalesce(j.sourceFile, j.file) from ReportJob j where j.id = :id")
    Optional<byte[]> findPreviewSource(@Param("id") UUID id);

    @Modifying
    @Query("""
            update ReportJob j set j.pageCount = :pages
            where j.id = :id and (j.pageCount is null or j.pageCount <> :pages)""")
    int updatePageCount(@Param("id") UUID id, @Param("pages") int pages);

    /** Retention (7 days): the cached pages go with the job (ON DELETE CASCADE). */
    @Modifying
    @Query("delete from ReportJob j where j.expiresAt < :now")
    int deleteExpired(@Param("now") Instant now);

    /** Jobs still waiting or running that were created before the moment (their worker is gone). */
    @Query("select j.id from ReportJob j where j.status in :statuses and j.createdAt < :before")
    List<UUID> findActiveCreatedBefore(@Param("statuses") Collection<ReportJobStatus> statuses,
                                       @Param("before") Instant before);
}
