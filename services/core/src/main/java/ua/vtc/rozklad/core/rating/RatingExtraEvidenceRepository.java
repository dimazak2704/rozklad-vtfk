package ua.vtc.rozklad.core.rating;

import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface RatingExtraEvidenceRepository extends JpaRepository<RatingExtraEvidence, UUID> {

    /** What lists show of the evidence, without the bytes. */
    @Query("""
            select new ua.vtc.rozklad.core.rating.RatingExtraEvidenceRepository$EvidenceMeta(
                e.claimId, e.contentType, e.fileName, e.sizeBytes)
            from RatingExtraEvidence e where e.claimId in :claimIds""")
    List<EvidenceMeta> metaOf(Collection<UUID> claimIds);

    record EvidenceMeta(UUID claimId, String contentType, String fileName, int sizeBytes) {
    }
}
