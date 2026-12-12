package ua.vtc.rozklad.core.curator.web;

import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.support.ServletUriComponentsBuilder;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.AttendanceBy;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.AttendanceDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.CuratedGroupDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.ExcuseCreate;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.ExcuseDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.ExcuseUpdate;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.ExcusesDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.OverviewDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.StudentAbsencesDto;
import ua.vtc.rozklad.core.curator.internal.CuratorReadService;
import ua.vtc.rozklad.core.curator.internal.CuratorReadService.Etagged;
import ua.vtc.rozklad.core.curator.internal.ExcuseService;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * {@code /api/me/curator/**} (TEACHER, ADMIN; DEC-05): the curator's own group — the list of curated groups, the
 * overview, attendance in hours, one student's absences and the excuses. A group or student the caller does not
 * curate is 404. Excuse changes carry {@code If-Match} with the version; the response's {@code ETag} is the new one.
 */
@RestController
@RequestMapping("/api/me/curator")
class MyCuratorController {

    private final CuratorReadService reads;
    private final ExcuseService excuses;

    MyCuratorController(CuratorReadService reads, ExcuseService excuses) {
        this.reads = reads;
        this.excuses = excuses;
    }

    @GetMapping("/groups")
    List<CuratedGroupDto> groups(CurrentUser user) {
        return reads.groups(user);
    }

    @GetMapping("/groups/{groupId}/overview")
    ResponseEntity<OverviewDto> overview(@PathVariable UUID groupId, @RequestParam(required = false) UUID semesterId,
                                         @RequestHeader(name = HttpHeaders.IF_NONE_MATCH, required = false)
                                         String ifNoneMatch, CurrentUser user) {
        return conditional(reads.overview(groupId, semesterId, user), ifNoneMatch);
    }

    @GetMapping("/groups/{groupId}/attendance")
    ResponseEntity<AttendanceDto> attendance(@PathVariable UUID groupId,
                                             @RequestParam(required = false) UUID semesterId,
                                             @RequestParam(defaultValue = "MONTH") String by,
                                             @RequestHeader(name = HttpHeaders.IF_NONE_MATCH, required = false)
                                             String ifNoneMatch, CurrentUser user) {
        return conditional(reads.attendance(groupId, semesterId, attendanceBy(by), user), ifNoneMatch);
    }

    @GetMapping("/students/{studentId}/absences")
    StudentAbsencesDto absences(@PathVariable UUID studentId, @RequestParam(required = false) UUID semesterId,
                                CurrentUser user) {
        return reads.studentAbsences(studentId, semesterId, user);
    }

    @GetMapping("/groups/{groupId}/excuses")
    ExcusesDto excuses(@PathVariable UUID groupId, @RequestParam(required = false) UUID semesterId,
                       CurrentUser user) {
        return excuses.list(groupId, semesterId, user);
    }

    @PostMapping("/groups/{groupId}/excuses")
    ResponseEntity<ExcuseDto> create(@PathVariable UUID groupId, @Valid @RequestBody ExcuseCreate request,
                                     CurrentUser user) {
        ExcuseService.Saved saved = excuses.create(groupId, request, user);
        return ResponseEntity.created(ServletUriComponentsBuilder.fromCurrentRequest().path("/{id}")
                        .buildAndExpand(saved.body().id()).toUri())
                .eTag(saved.etag()).body(saved.body());
    }

    @PutMapping("/groups/{groupId}/excuses/{excuseId}")
    ResponseEntity<ExcuseDto> update(@PathVariable UUID groupId, @PathVariable UUID excuseId,
                                     @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
                                     @Valid @RequestBody ExcuseUpdate request, CurrentUser user) {
        ExcuseService.Saved saved = excuses.update(groupId, excuseId, ifMatch, request, user);
        return ResponseEntity.ok().eTag(saved.etag()).body(saved.body());
    }

    @DeleteMapping("/groups/{groupId}/excuses/{excuseId}")
    ResponseEntity<Void> delete(@PathVariable UUID groupId, @PathVariable UUID excuseId,
                                @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
                                CurrentUser user) {
        excuses.delete(groupId, excuseId, ifMatch, user);
        return ResponseEntity.noContent().build();
    }

    /** {@code by=month|discipline}, case-insensitive; anything else is 400 like a wrong enum. */
    private static AttendanceBy attendanceBy(String by) {
        for (AttendanceBy value : AttendanceBy.values()) {
            if (value.name().equalsIgnoreCase(by)) {
                return value;
            }
        }
        throw ua.vtc.rozklad.core.shared.error.FieldValidationException.of("by",
                "Оберіть month (за місяцями) або discipline (за дисциплінами).");
    }

    private static <T> ResponseEntity<T> conditional(Etagged<T> read, String ifNoneMatch) {
        ResponseEntity.BodyBuilder response = ResponseEntity
                .status(read.matches(ifNoneMatch) ? HttpStatus.NOT_MODIFIED : HttpStatus.OK)
                .eTag(read.etag())
                .cacheControl(CacheControl.noCache().cachePrivate())
                .varyBy(HttpHeaders.AUTHORIZATION);
        return read.matches(ifNoneMatch) ? response.build() : response.body(read.body());
    }
}
