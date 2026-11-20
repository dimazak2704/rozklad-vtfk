package ua.vtc.rozklad.core.contingent.web;

import jakarta.validation.Valid;
import java.net.URI;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.support.ServletUriComponentsBuilder;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.GroupStudentDto;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.GroupStudentRequest;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.StudentDetailDto;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.SubgroupAssignmentDto;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.SubgroupAssignmentRequest;
import ua.vtc.rozklad.core.contingent.internal.StudentService;
import ua.vtc.rozklad.core.contingent.internal.SubgroupAssignmentService;

/**
 * Students of one group: the roster on a date ({@code GET /students?on=}, today by default), a new student enrolled
 * in the group ({@code POST /students}) and the students' subgroups in a semester ({@code /student-subgroups}; the
 * catalog's {@code /subgroups} are the subgroups themselves).
 */
@RestController
@RequestMapping("/api/admin/groups/{groupId}")
class AdminGroupStudentController {

    private final StudentService students;
    private final SubgroupAssignmentService subgroups;

    AdminGroupStudentController(StudentService students, SubgroupAssignmentService subgroups) {
        this.students = students;
        this.subgroups = subgroups;
    }

    @GetMapping("/students")
    List<GroupStudentDto> roster(@PathVariable UUID groupId, @RequestParam(required = false) LocalDate on) {
        return students.roster(groupId, on);
    }

    /** 201 with {@code Location: /api/admin/students/{id}}. */
    @PostMapping("/students")
    ResponseEntity<StudentDetailDto> create(@PathVariable UUID groupId,
                                            @Valid @RequestBody GroupStudentRequest request) {
        StudentDetailDto created = students.createInGroup(groupId, request);
        URI location = ServletUriComponentsBuilder.fromCurrentContextPath().path("/api/admin/students/{id}")
                .buildAndExpand(created.student().id()).toUri();
        return ResponseEntity.created(location).body(created);
    }

    @GetMapping("/student-subgroups")
    List<SubgroupAssignmentDto> subgroups(@PathVariable UUID groupId, @RequestParam UUID semesterId) {
        return subgroups.list(groupId, semesterId);
    }

    @PutMapping("/student-subgroups")
    List<SubgroupAssignmentDto> assign(@PathVariable UUID groupId, @RequestParam UUID semesterId,
                                       @Valid @RequestBody SubgroupAssignmentRequest request) {
        return subgroups.assign(groupId, semesterId, request);
    }
}
