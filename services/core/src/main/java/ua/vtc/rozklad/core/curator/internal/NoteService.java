package ua.vtc.rozklad.core.curator.internal;

import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.curator.CuratorNote;
import ua.vtc.rozklad.core.curator.CuratorNoteRepository;
import ua.vtc.rozklad.core.curator.internal.CuratorAccess.GroupAccess;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.NoteDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.NoteWrite;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.NotesDto;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * The curator's private notes about students (C-05). A note follows the group it was written in (DEC-22): the
 * group's current curator and every admin read, write, change and delete the group's notes. A teacher who teaches
 * the group but does not curate it gets 403 {@value CuratorProblems#NOTES_FORBIDDEN} (they know the group; the notes
 * are not theirs); anybody else 404. Changes carry {@code If-Match} with the note's version: missing → 428, stale →
 * 409. The body is personal and never logged.
 */
@Service
public class NoteService {

    private static final Logger log = LoggerFactory.getLogger(NoteService.class);

    private final CuratorAccess access;
    private final CuratorNoteRepository notes;
    private final ContingentQueries contingent;
    private final JournalQueries journal;

    NoteService(CuratorAccess access, CuratorNoteRepository notes, ContingentQueries contingent,
                JournalQueries journal) {
        this.access = access;
        this.notes = notes;
        this.contingent = contingent;
        this.journal = journal;
    }

    /** The student's notes in the group, the latest first. */
    @Transactional(readOnly = true)
    public NotesDto list(UUID groupId, UUID studentId, CurrentUser user) {
        GroupAccess group = group(groupId, user);
        StudentRef student = student(groupId, studentId);
        List<NoteDto> items = notes.findInGroup(groupId, List.of(studentId)).stream()
                .map(note -> dto(note, user)).toList();
        return new NotesDto(CuratorReadService.student(student), CuratorReadService.group(group), items);
    }

    @Transactional
    public Saved create(UUID groupId, UUID studentId, NoteWrite request, CurrentUser user) {
        GroupAccess group = group(groupId, user);
        StudentRef student = student(groupId, studentId);
        CuratorNote note = notes.saveAndFlush(new CuratorNote(student.id(), groupId, request.body().strip(),
                user.id(), CuratorAccess.actorName(group)));
        log.info("Curator note {} about student {} in group {} written by {}", note.getId(), student.id(), groupId,
                user.username());
        return new Saved(etag(note), dto(note, user));
    }

    /** @throws org.springframework.web.ErrorResponseException 428 without {@code If-Match}, 409 when stale */
    @Transactional
    public Saved update(UUID groupId, UUID noteId, String ifMatch, NoteWrite request, CurrentUser user) {
        GroupAccess group = group(groupId, user);
        long version = ExcuseService.version(ifMatch);
        CuratorNote note = own(groupId, noteId);
        if (note.getVersion() != version) {
            throw CuratorProblems.noteChanged();
        }
        note.change(request.body().strip(), CuratorAccess.actorName(group));
        notes.saveAndFlush(note);
        log.info("Curator note {} changed by {}", note.getId(), user.username());
        return new Saved(etag(note), dto(note, user));
    }

    @Transactional
    public void delete(UUID groupId, UUID noteId, String ifMatch, CurrentUser user) {
        group(groupId, user);
        long version = ExcuseService.version(ifMatch);
        CuratorNote note = own(groupId, noteId);
        if (note.getVersion() != version) {
            throw CuratorProblems.noteChanged();
        }
        notes.delete(note);
        notes.flush();
        log.info("Curator note {} deleted by {}", note.getId(), user.username());
    }

    // ------------------------------------------------------------------ rules

    /** The group if the caller curates it or is an admin; a teacher of the group 403, anybody else 404. */
    GroupAccess group(UUID groupId, CurrentUser user) {
        try {
            return access.group(groupId, user);
        } catch (NotFoundException notCurator) {
            if (teaches(groupId, user)) {
                throw CuratorProblems.notesForbidden();
            }
            throw notCurator;
        }
    }

    /** The caller owns, substitutes in or curates a gradebook of the group in the active semester. */
    private boolean teaches(UUID groupId, CurrentUser user) {
        UUID teacherId = access.teacherOf(user);
        if (teacherId == null) {
            return false;
        }
        UUID semesterId;
        try {
            semesterId = access.context(null).semester().id();
        } catch (BusinessRuleException noActiveSemester) {
            return false;
        }
        return journal.gradebooksVisibleTo(teacherId, semesterId).stream()
                .anyMatch(visible -> visible.gradebook().groupId().equals(groupId));
    }

    private StudentRef student(UUID groupId, UUID studentId) {
        if (!access.wasMember(groupId, studentId)) {
            throw CuratorProblems.studentNotFound();
        }
        StudentRef student = contingent.studentRefs(List.of(studentId)).get(studentId);
        if (student == null) {
            throw CuratorProblems.studentNotFound();
        }
        return student;
    }

    /** A note of this group; one of another group (or unknown) is 404. */
    private CuratorNote own(UUID groupId, UUID noteId) {
        return notes.findById(noteId).filter(note -> note.getGroupId().equals(groupId))
                .orElseThrow(CuratorProblems::noteNotFound);
    }

    static NoteDto dto(CuratorNote note, CurrentUser user) {
        return new NoteDto(note.getId(), note.getStudentId(), note.getGroupId(), note.getBody(), note.getCreatedBy(),
                note.getCreatedAt(), note.getUpdatedBy(), note.getUpdatedAt(),
                user.id() != null && Objects.equals(user.id(), note.getAuthorAccountId()), note.getVersion());
    }

    static String etag(CuratorNote note) {
        return "\"" + note.getVersion() + "\"";
    }

    /** A written note with its ETag. */
    public record Saved(String etag, NoteDto body) {
    }
}
