package ua.vtc.rozklad.core.assist;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface AssistSuggestionRepository extends JpaRepository<AssistSuggestion, UUID> {

    Optional<AssistSuggestion> findByIdAndExpiresAtAfter(UUID id, Instant now);

    Optional<AssistSuggestion> findFirstByPurposeAndScopeKeyAndExpiresAtAfterOrderByCreatedAtDesc(
            AssistPurpose purpose, String scopeKey, Instant now);

    @Modifying
    @Query("delete from AssistSuggestion s where s.expiresAt <= :now")
    int deleteExpired(@Param("now") Instant now);
}
