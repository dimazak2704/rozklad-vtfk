package ua.vtc.rozklad.core.classroom;

import jakarta.persistence.LockModeType;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ClassroomSettingRepository extends JpaRepository<ClassroomSetting, UUID> {

    /** The row locked until the end of the transaction: a PUT compares the version and writes. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select s from ClassroomSetting s where s.id = :id")
    Optional<ClassroomSetting> findForUpdate(@Param("id") UUID id);
}
