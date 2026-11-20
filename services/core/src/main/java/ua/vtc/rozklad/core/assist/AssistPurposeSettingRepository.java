package ua.vtc.rozklad.core.assist;

import jakarta.persistence.LockModeType;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

public interface AssistPurposeSettingRepository extends JpaRepository<AssistPurposeSetting, AssistPurpose> {

    /** Every row, locked until the end of the transaction: a list PUT compares and writes the whole list. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select s from AssistPurposeSetting s")
    List<AssistPurposeSetting> findAllForUpdate();
}
