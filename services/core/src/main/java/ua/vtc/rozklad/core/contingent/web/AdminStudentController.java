package ua.vtc.rozklad.core.contingent.web;

import jakarta.validation.Valid;
import java.time.LocalDate;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.contingent.internal.StudentBulkService;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.BulkRequest;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.BulkResult;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.FundingRequest;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.MembershipChangeRequest;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.StudentDetailDto;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.StudentDto;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.StudentRequest;
import ua.vtc.rozklad.core.contingent.internal.StudentService;
import ua.vtc.rozklad.core.shared.web.Created;
import ua.vtc.rozklad.core.shared.web.PageQuery;
import ua.vtc.rozklad.core.shared.web.PageResponse;

/**
 * {@code /api/admin/students}: list ({@code q}, state on {@code on}; sort {@code lastName|firstName|recordBookNo|
 * createdAt}), CRUD, membership changes ({@code POST /{id}/memberships}), dated funding ({@code /{id}/funding}) and
 * the bulk paste ({@code POST /bulk?dryRun=true}).
 */
@RestController
@RequestMapping("/api/admin/students")
class AdminStudentController {

    private final StudentService students;
    private final StudentBulkService bulk;

    AdminStudentController(StudentService students, StudentBulkService bulk) {
        this.students = students;
        this.bulk = bulk;
    }

    @GetMapping
    PageResponse<StudentDto> list(@RequestParam(required = false) String q,
                                  @RequestParam(required = false) LocalDate on, PageQuery page) {
        return students.list(q, on, page);
    }

    @GetMapping("/{id}")
    StudentDetailDto get(@PathVariable UUID id, @RequestParam(required = false) LocalDate on) {
        return students.get(id, on);
    }

    @PostMapping
    ResponseEntity<StudentDetailDto> create(@Valid @RequestBody StudentRequest request) {
        StudentDetailDto created = students.create(request);
        return Created.at(created.student().id(), created);
    }

    @PutMapping("/{id}")
    StudentDetailDto update(@PathVariable UUID id, @Valid @RequestBody StudentRequest request) {
        return students.update(id, request);
    }

    @DeleteMapping("/{id}")
    ResponseEntity<Void> delete(@PathVariable UUID id) {
        students.delete(id);
        return ResponseEntity.noContent().build();
    }

    /** Зарахування, переведення, академвідпустка, відрахування, поновлення. */
    @PostMapping("/{id}/memberships")
    StudentDetailDto changeMembership(@PathVariable UUID id, @Valid @RequestBody MembershipChangeRequest request) {
        return students.changeMembership(id, request);
    }

    @PostMapping("/{id}/funding")
    StudentDetailDto setFunding(@PathVariable UUID id, @Valid @RequestBody FundingRequest request) {
        return students.setFunding(id, request);
    }

    @DeleteMapping("/{id}/funding/{fundingId}")
    StudentDetailDto deleteFunding(@PathVariable UUID id, @PathVariable UUID fundingId) {
        return students.deleteFunding(id, fundingId);
    }

    /** Paste from Sheets; {@code dryRun=true} answers what would happen and writes nothing. */
    @PostMapping("/bulk")
    BulkResult bulk(@RequestParam(defaultValue = "false") boolean dryRun, @Valid @RequestBody BulkRequest request) {
        return dryRun ? bulk.preview(request) : bulk.apply(request);
    }
}
