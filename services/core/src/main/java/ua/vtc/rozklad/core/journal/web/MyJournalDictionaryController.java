package ua.vtc.rozklad.core.journal.web;

import jakarta.validation.Valid;
import java.util.List;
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
import ua.vtc.rozklad.core.identity.CurrentUserService;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.LabelDto;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.LabelRequest;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.MarkDto;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.MarkRequest;
import ua.vtc.rozklad.core.journal.internal.LabelService;
import ua.vtc.rozklad.core.journal.internal.MarkService;
import ua.vtc.rozklad.core.shared.web.Created;

/**
 * {@code /api/me/journal/marks} and {@code /labels}: the signed-in teacher reads the college's entries and their own,
 * and changes only their own (a college entry is 403 {@code JOURNAL_NOT_OWNER}, another teacher's is 404). An
 * account without a linked teacher gets 403.
 */
@RestController
@RequestMapping("/api/me/journal")
class MyJournalDictionaryController {

    private final MarkService marks;
    private final LabelService labels;
    private final CurrentUserService currentUser;

    MyJournalDictionaryController(MarkService marks, LabelService labels, CurrentUserService currentUser) {
        this.marks = marks;
        this.labels = labels;
        this.currentUser = currentUser;
    }

    @GetMapping("/marks")
    List<MarkDto> marks() {
        return marks.visibleTo(currentUser.requireTeacherId());
    }

    @PostMapping("/marks")
    ResponseEntity<MarkDto> createMark(@Valid @RequestBody MarkRequest request) {
        MarkDto created = marks.create(currentUser.requireTeacherId(), request);
        return Created.at(created.id(), created);
    }

    @PutMapping("/marks/{id}")
    MarkDto updateMark(@PathVariable UUID id, @Valid @RequestBody MarkRequest request) {
        return marks.update(currentUser.requireTeacherId(), id, request);
    }

    @DeleteMapping("/marks/{id}")
    ResponseEntity<Void> deleteMark(@PathVariable UUID id, @RequestParam(required = false) Long version) {
        marks.delete(currentUser.requireTeacherId(), id, version);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/labels")
    List<LabelDto> labels() {
        return labels.visibleTo(currentUser.requireTeacherId());
    }

    @PostMapping("/labels")
    ResponseEntity<LabelDto> createLabel(@Valid @RequestBody LabelRequest request) {
        LabelDto created = labels.create(currentUser.requireTeacherId(), request);
        return Created.at(created.id(), created);
    }

    @PutMapping("/labels/{id}")
    LabelDto updateLabel(@PathVariable UUID id, @Valid @RequestBody LabelRequest request) {
        return labels.update(currentUser.requireTeacherId(), id, request);
    }

    @DeleteMapping("/labels/{id}")
    ResponseEntity<Void> deleteLabel(@PathVariable UUID id, @RequestParam(required = false) Long version) {
        labels.delete(currentUser.requireTeacherId(), id, version);
        return ResponseEntity.noContent().build();
    }
}
