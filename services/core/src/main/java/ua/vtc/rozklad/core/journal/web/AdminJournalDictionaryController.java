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
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.LabelDto;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.LabelRequest;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.MarkDto;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.MarkRequest;
import ua.vtc.rozklad.core.journal.internal.LabelService;
import ua.vtc.rozklad.core.journal.internal.MarkService;
import ua.vtc.rozklad.core.shared.web.Created;

/**
 * {@code /api/admin/journal/marks} and {@code /labels}: the college's marks and labels. Teachers' own entries are
 * not visible here. {@code DELETE …?version=} checks the version when given.
 */
@RestController
@RequestMapping("/api/admin/journal")
class AdminJournalDictionaryController {

    private final MarkService marks;
    private final LabelService labels;

    AdminJournalDictionaryController(MarkService marks, LabelService labels) {
        this.marks = marks;
        this.labels = labels;
    }

    @GetMapping("/marks")
    List<MarkDto> marks() {
        return marks.college();
    }

    @PostMapping("/marks")
    ResponseEntity<MarkDto> createMark(@Valid @RequestBody MarkRequest request) {
        MarkDto created = marks.create(null, request);
        return Created.at(created.id(), created);
    }

    @PutMapping("/marks/{id}")
    MarkDto updateMark(@PathVariable UUID id, @Valid @RequestBody MarkRequest request) {
        return marks.update(null, id, request);
    }

    @DeleteMapping("/marks/{id}")
    ResponseEntity<Void> deleteMark(@PathVariable UUID id, @RequestParam(required = false) Long version) {
        marks.delete(null, id, version);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/labels")
    List<LabelDto> labels() {
        return labels.college();
    }

    @PostMapping("/labels")
    ResponseEntity<LabelDto> createLabel(@Valid @RequestBody LabelRequest request) {
        LabelDto created = labels.create(null, request);
        return Created.at(created.id(), created);
    }

    @PutMapping("/labels/{id}")
    LabelDto updateLabel(@PathVariable UUID id, @Valid @RequestBody LabelRequest request) {
        return labels.update(null, id, request);
    }

    @DeleteMapping("/labels/{id}")
    ResponseEntity<Void> deleteLabel(@PathVariable UUID id, @RequestParam(required = false) Long version) {
        labels.delete(null, id, version);
        return ResponseEntity.noContent().build();
    }
}
