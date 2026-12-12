package ua.vtc.rozklad.core.curator.internal;

import java.util.UUID;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.curator.CuratorExcuse;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.ExcuseDto;

/** {@link CuratorExcuse} → {@link ExcuseDto}. */
final class ExcuseMapper {

    private ExcuseMapper() {
    }

    /**
     * @param requestGroupId the group of the request: the excuse is editable there only if entered there
     * @param admin          the caller is an admin: sees the personal note of an excuse of any group
     */
    static ExcuseDto dto(CuratorExcuse excuse, StudentRef student, UUID requestGroupId, int coveredHours,
                         boolean admin) {
        boolean ownGroup = excuse.getGroupId().equals(requestGroupId);
        // примітка особиста: куратор іншої групи студента (до чи після переведення) бачить лише дати й причину
        String note = ownGroup || admin ? excuse.getNote() : null;
        return new ExcuseDto(excuse.getId(), CuratorReadService.student(student), excuse.getGroupId(),
                excuse.getDateFrom(), excuse.getDateTo(), excuse.getReason(), note,
                ownGroup, coveredHours, excuse.getCreatedBy(),
                excuse.getCreatedAt(), excuse.getUpdatedBy(), excuse.getUpdatedAt(), excuse.getVersion());
    }

    /** The strong ETag of an excuse: its version. */
    static String etag(CuratorExcuse excuse) {
        return "\"" + excuse.getVersion() + "\"";
    }
}
