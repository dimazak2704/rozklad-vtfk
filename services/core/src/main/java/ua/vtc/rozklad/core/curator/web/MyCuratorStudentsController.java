package ua.vtc.rozklad.core.curator.web;

import jakarta.validation.Valid;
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
import ua.vtc.rozklad.core.curator.internal.CuratorGradesService;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.GroupGradesDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.GroupLabelsDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.GroupRisksDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.LabelCreate;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.LabelUpdate;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.NoteDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.NoteWrite;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.NotesDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.StudentCardDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.StudentLabelDto;
import ua.vtc.rozklad.core.curator.internal.CuratorReadService.Etagged;
import ua.vtc.rozklad.core.curator.internal.GroupLabelService;
import ua.vtc.rozklad.core.curator.internal.NoteService;
import ua.vtc.rozklad.core.curator.internal.RiskService;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * {@code /api/me/curator/**}, second wave (TEACHER, ADMIN; C-04, C-05, C-06): the group's grades summary, the risk
 * list, the student card, the curator's notes (DEC-22) and group labels. A group or student the caller does not
 * curate is 404; a teacher of the group asking for notes gets 403. Note and label changes carry {@code If-Match}
 * with the version; the response's {@code ETag} is the new one.
 */
@RestController
@RequestMapping("/api/me/curator")
class MyCuratorStudentsController {

    private final CuratorGradesService grades;
    private final RiskService risks;
    private final NoteService notes;
    private final GroupLabelService labels;

    MyCuratorStudentsController(CuratorGradesService grades, RiskService risks, NoteService notes,
                                GroupLabelService labels) {
        this.grades = grades;
        this.risks = risks;
        this.notes = notes;
        this.labels = labels;
    }

    @GetMapping("/groups/{groupId}/grades")
    ResponseEntity<GroupGradesDto> grades(@PathVariable UUID groupId, @RequestParam(required = false) UUID semesterId,
                                          @RequestHeader(name = HttpHeaders.IF_NONE_MATCH, required = false)
                                          String ifNoneMatch, CurrentUser user) {
        return conditional(grades.grades(groupId, semesterId, user), ifNoneMatch);
    }

    @GetMapping("/groups/{groupId}/risks")
    ResponseEntity<GroupRisksDto> risks(@PathVariable UUID groupId, @RequestParam(required = false) UUID semesterId,
                                        @RequestHeader(name = HttpHeaders.IF_NONE_MATCH, required = false)
                                        String ifNoneMatch, CurrentUser user) {
        return conditional(risks.risks(groupId, semesterId, user), ifNoneMatch);
    }

    @GetMapping("/students/{studentId}")
    ResponseEntity<StudentCardDto> card(@PathVariable UUID studentId, @RequestParam(required = false) UUID semesterId,
                                        CurrentUser user) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(grades.card(studentId, semesterId, user));
    }

    // ------------------------------------------------------------------ notes

    @GetMapping("/groups/{groupId}/students/{studentId}/notes")
    ResponseEntity<NotesDto> notes(@PathVariable UUID groupId, @PathVariable UUID studentId, CurrentUser user) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(notes.list(groupId, studentId, user));
    }

    @PostMapping("/groups/{groupId}/students/{studentId}/notes")
    ResponseEntity<NoteDto> createNote(@PathVariable UUID groupId, @PathVariable UUID studentId,
                                       @Valid @RequestBody NoteWrite request, CurrentUser user) {
        NoteService.Saved saved = notes.create(groupId, studentId, request, user);
        return ResponseEntity.created(ServletUriComponentsBuilder.fromCurrentContextPath()
                        .path("/api/me/curator/groups/{groupId}/notes/{id}")
                        .buildAndExpand(groupId, saved.body().id()).toUri())
                .eTag(saved.etag()).body(saved.body());
    }

    @PutMapping("/groups/{groupId}/notes/{noteId}")
    ResponseEntity<NoteDto> updateNote(@PathVariable UUID groupId, @PathVariable UUID noteId,
                                       @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
                                       @Valid @RequestBody NoteWrite request, CurrentUser user) {
        NoteService.Saved saved = notes.update(groupId, noteId, ifMatch, request, user);
        return ResponseEntity.ok().eTag(saved.etag()).body(saved.body());
    }

    @DeleteMapping("/groups/{groupId}/notes/{noteId}")
    ResponseEntity<Void> deleteNote(@PathVariable UUID groupId, @PathVariable UUID noteId,
                                    @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
                                    CurrentUser user) {
        notes.delete(groupId, noteId, ifMatch, user);
        return ResponseEntity.noContent().build();
    }

    // ------------------------------------------------------------------ group labels

    @GetMapping("/groups/{groupId}/labels")
    GroupLabelsDto labels(@PathVariable UUID groupId, @RequestParam(required = false) UUID semesterId,
                          CurrentUser user) {
        return labels.list(groupId, semesterId, user);
    }

    @PostMapping("/groups/{groupId}/labels")
    ResponseEntity<StudentLabelDto> createLabel(@PathVariable UUID groupId, @Valid @RequestBody LabelCreate request,
                                                CurrentUser user) {
        GroupLabelService.Saved saved = labels.create(groupId, request, user);
        return ResponseEntity.created(ServletUriComponentsBuilder.fromCurrentRequest().path("/{id}")
                        .buildAndExpand(saved.body().id()).toUri())
                .eTag(saved.etag()).body(saved.body());
    }

    @PutMapping("/groups/{groupId}/labels/{labelId}")
    ResponseEntity<StudentLabelDto> updateLabel(@PathVariable UUID groupId, @PathVariable UUID labelId,
                                                @RequestHeader(name = HttpHeaders.IF_MATCH, required = false)
                                                String ifMatch, @Valid @RequestBody LabelUpdate request,
                                                CurrentUser user) {
        GroupLabelService.Saved saved = labels.update(groupId, labelId, ifMatch, request, user);
        return ResponseEntity.ok().eTag(saved.etag()).body(saved.body());
    }

    @DeleteMapping("/groups/{groupId}/labels/{labelId}")
    ResponseEntity<Void> deleteLabel(@PathVariable UUID groupId, @PathVariable UUID labelId,
                                     @RequestParam(required = false) UUID semesterId,
                                     @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
                                     CurrentUser user) {
        labels.delete(groupId, labelId, ifMatch, semesterId, user);
        return ResponseEntity.noContent().build();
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
