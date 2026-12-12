package ua.vtc.rozklad.core.cabinet.internal.notify;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.core.cabinet.internal.CabinetProblems;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.AddressedStudent;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.GroupDto;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.SubstitutionStudentsDto;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.substitution.ChangeRepository;

/**
 * Who a published change of the timetable concerns (S-07, the student substitution push of 2-4a): the students of the
 * change's group on its date in the affected subgroup ({@link ContingentQueries#cohort}; for a subgroup the split of
 * the replaced discipline decides, as in the student's schedule), narrowed to those with a linked sign-in account core
 * has not switched off. Whether a student has bound Telegram is notification's to know. Nothing is returned for a
 * change that is not APPLIED.
 */
@Service
@Transactional(readOnly = true)
public class SubstitutionAudienceService {

    private final ChangeRepository changes;
    private final ContingentQueries contingent;
    private final StudentDirectory students;
    private final CatalogQueries catalog;

    SubstitutionAudienceService(ChangeRepository changes, ContingentQueries contingent, StudentDirectory students,
                                CatalogQueries catalog) {
        this.changes = changes;
        this.contingent = contingent;
        this.students = students;
        this.catalog = catalog;
    }

    /** @throws ua.vtc.rozklad.core.shared.error.NotFoundException an unknown change */
    public SubstitutionStudentsDto students(UUID changeId) {
        Change change = changes.findById(changeId).orElseThrow(CabinetProblems::changeNotFound);
        GroupRef group = catalog.groupRefs(List.of(change.getGroupId())).get(change.getGroupId());
        List<AddressedStudent> addressed = new ArrayList<>();
        if (change.getStatus() == ChangeStatus.APPLIED) {
            UUID discipline = change.getOrigDisciplineId() != null ? change.getOrigDisciplineId()
                    : change.getNewDisciplineId();
            List<StudentRef> cohort = change.getSubgroupNumber() > 0 && discipline == null ? List.of()
                    : contingent.cohort(change.getGroupId(), discipline, change.getSubgroupNumber(),
                    change.getDate());
            Map<UUID, UUID> accounts = students.reachableAccounts(cohort.stream().map(StudentRef::id).toList());
            for (StudentRef student : cohort) {
                UUID account = accounts.get(student.id());
                if (account != null) {
                    addressed.add(new AddressedStudent(student.id(), account));
                }
            }
        }
        return new SubstitutionStudentsDto(change.getId(), change.getDate(), change.getPairFrom(),
                change.getPairTo(), new GroupDto(change.getGroupId(), group == null ? null : group.code()),
                change.getSubgroupNumber(), change.getStatus(), addressed);
    }
}
