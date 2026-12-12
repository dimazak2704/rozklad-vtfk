package ua.vtc.rozklad.core.curator.internal;

import java.util.UUID;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.curator.CuratorExcuse;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.ExcuseDto;

/** {@link CuratorExcuse} → {@link ExcuseDto}. */
final class ExcuseMapper {

    private ExcuseMapper() {
    }

    /** @param requestGroupId the group of the request: the excuse is editable there only if entered there */
    static ExcuseDto dto(CuratorExcuse excuse, StudentRef student, UUID requestGroupId, int coveredHours) {
        return new ExcuseDto(excuse.getId(), CuratorReadService.student(student), excuse.getGroupId(),
                excuse.getDateFrom(), excuse.getDateTo(), excuse.getReason(), excuse.getNote(),
                excuse.getGroupId().equals(requestGroupId), coveredHours, excuse.getCreatedBy(),
                excuse.getCreatedAt(), excuse.getUpdatedBy(), excuse.getUpdatedAt(), excuse.getVersion());
    }

    /** The strong ETag of an excuse: its version. */
    static String etag(CuratorExcuse excuse) {
        return "\"" + excuse.getVersion() + "\"";
    }
}
