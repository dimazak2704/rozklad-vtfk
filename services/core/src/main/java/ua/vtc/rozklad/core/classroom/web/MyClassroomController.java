package ua.vtc.rozklad.core.classroom.web;

import jakarta.validation.Valid;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.ClassroomListDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.CoursesDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.CreateRequest;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.CreateResponse;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.LinkRequest;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.RowDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.SendRequest;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.SendResponse;
import ua.vtc.rozklad.core.classroom.internal.ClassroomExports;
import ua.vtc.rozklad.core.classroom.internal.ClassroomExports.ExportFile;
import ua.vtc.rozklad.core.classroom.internal.ClassroomService;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * {@code /api/me/classroom} (TEACHER, ADMIN; I-01): the classes of the caller's gradebooks or of a group, «Створити
 * відсутні», linking an existing course, unlinking (the Google course stays), the teacher's Google courses, the
 * curator's export and «Надіслати групі через бота». The gradebook owner writes; the curator, the group's viewers
 * and the admin read.
 */
@RestController
@RequestMapping("/api/me/classroom")
class MyClassroomController {

    private final ClassroomService classrooms;
    private final ClassroomExports exports;

    MyClassroomController(ClassroomService classrooms, ClassroomExports exports) {
        this.classrooms = classrooms;
        this.exports = exports;
    }

    @GetMapping
    ClassroomListDto list(@RequestParam(required = false) UUID groupId,
                          @RequestParam(required = false) UUID semesterId, CurrentUser user) {
        return classrooms.list(user, groupId, semesterId);
    }

    /** Per-row results; Google's quota or an outage stops the batch with 429/503 and the rows done so far. */
    @PostMapping("/create")
    CreateResponse create(@Valid @RequestBody CreateRequest request, CurrentUser user) {
        return classrooms.create(user, request);
    }

    @PostMapping("/link")
    @ResponseStatus(HttpStatus.CREATED)
    RowDto link(@Valid @RequestBody LinkRequest request, CurrentUser user) {
        return classrooms.link(user, request);
    }

    /** Unlinks only: the course in Google is never edited or deleted. {@code If-Match} = the link's version. */
    @DeleteMapping("/{gradebookId}")
    ResponseEntity<Void> unlink(@PathVariable UUID gradebookId,
                                @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
                                CurrentUser user) {
        classrooms.unlink(user, gradebookId, ifMatch);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/courses")
    CoursesDto courses(CurrentUser user) {
        return classrooms.courses(user);
    }

    @PostMapping("/send")
    SendResponse send(@Valid @RequestBody SendRequest request, CurrentUser user) {
        return classrooms.send(user, request);
    }

    @GetMapping("/export.xlsx")
    ResponseEntity<byte[]> exportXlsx(@RequestParam UUID groupId, @RequestParam(required = false) UUID semesterId,
                                      CurrentUser user) {
        return file(exports.xlsx(user, groupId, semesterId));
    }

    @GetMapping("/export.pdf")
    ResponseEntity<byte[]> exportPdf(@RequestParam UUID groupId, @RequestParam(required = false) UUID semesterId,
                                     CurrentUser user) {
        return file(exports.pdf(user, groupId, semesterId));
    }

    private static ResponseEntity<byte[]> file(ExportFile file) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .header(HttpHeaders.CONTENT_TYPE, file.mediaType())
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(file.fileName(), StandardCharsets.UTF_8).build().toString())
                .body(file.content());
    }
}
