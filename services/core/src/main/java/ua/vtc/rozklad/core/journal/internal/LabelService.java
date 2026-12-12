package ua.vtc.rozklad.core.journal.internal;

import static ua.vtc.rozklad.core.shared.persistence.EntityGuards.checkVersion;

import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.journal.JournalLabel;
import ua.vtc.rozklad.core.journal.JournalLabelRepository;
import ua.vtc.rozklad.core.journal.JournalStructureChanged;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.LabelDto;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.LabelRequest;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.persistence.EntityGuards;
import ua.vtc.rozklad.core.shared.text.UkrainianText;

/**
 * Довідник міток журналу. {@code owner} null works with the college's labels (ADMIN), a teacher id with that
 * teacher's own labels. A name is unique case-insensitively among the labels a teacher sees, the same rule as for
 * mark codes (§11.6), so a legend never shows two labels with one name. A label is hidden from students unless it is
 * flagged {@code visibleToStudent} (DEC-16).
 */
@Service
@Transactional(readOnly = true)
public class LabelService {

    static final String COLLEGE_READ_ONLY = "Мітки коледжу змінює адміністратор.";

    private static final int POSITION_STEP = 10;
    private static final int MAX_POSITION = 9999;

    private final JournalLabelRepository labels;
    private final JournalEvents events;

    LabelService(JournalLabelRepository labels, JournalEvents events) {
        this.labels = labels;
        this.events = events;
    }

    /** The college's labels (inactive included), by position and name. */
    public List<LabelDto> college() {
        return labels.findCollege().stream().map(LabelDto::of).toList();
    }

    /** The college's labels, then the teacher's own. */
    public List<LabelDto> visibleTo(UUID teacherId) {
        return labels.findVisibleTo(teacherId).stream().map(LabelDto::of).toList();
    }

    /** Labels by id (another teacher's that a gradebook uses), flagged {@code foreign}. */
    public List<LabelDto> foreign(Collection<UUID> ids) {
        return ids.isEmpty() ? List.of() : labels.findAllById(ids).stream()
                .sorted(Comparator.comparing(JournalLabel::getName)).map(label -> LabelDto.of(label, true)).toList();
    }

    @Transactional
    public LabelDto create(UUID owner, LabelRequest request) {
        labels.lockDictionary();
        String name = request.name().strip();
        checkName(owner, null, name);
        JournalLabel label = new JournalLabel(owner, request.target(), name, request.meaning().strip());
        label.setColorToken(request.colorToken());
        label.setVisibleToStudent(Boolean.TRUE.equals(request.visibleToStudent()));
        label.setActive(request.active() == null || request.active());
        int last = owner == null ? labels.maxCollegePosition() : labels.maxOwnPosition(owner);
        label.setPosition(request.position() != null ? request.position()
                : Math.min(MAX_POSITION, last + POSITION_STEP));
        labels.saveAndFlush(label);
        return LabelDto.of(label);
    }

    @Transactional
    public LabelDto update(UUID owner, UUID id, LabelRequest request) {
        labels.lockDictionary();
        JournalLabel label = findOwned(owner, id);
        checkVersion(label, request.version());
        String name = request.name().strip();
        checkName(owner, label, name);
        label.setTarget(request.target());
        label.setName(name);
        label.setMeaning(request.meaning().strip());
        label.setColorToken(request.colorToken());
        if (request.visibleToStudent() != null) {
            label.setVisibleToStudent(request.visibleToStudent());
        }
        if (request.active() != null) {
            label.setActive(request.active());
        }
        if (request.position() != null) {
            label.setPosition(request.position());
        }
        labels.flush();
        events.structureChanged(labels.findGradebooksUsing(label.getId()),
                JournalStructureChanged.Reason.LABEL_EDITED);
        return LabelDto.of(label);
    }

    /** A label put on columns, cells or students cannot be deleted (409): switch it off instead. */
    @Transactional
    public void delete(UUID owner, UUID id, Long version) {
        labels.lockDictionary();
        JournalLabel label = findOwned(owner, id);
        checkVersion(label, version);
        EntityGuards.deleteOrConflict(labels, label, () -> "Мітку «%s» уже використано в журналах: її можна вимкнути."
                .formatted(label.getName()));
    }

    private void checkName(UUID owner, JournalLabel self, String name) {
        List<JournalLabel> clashes = labels.findAllByNameKey(MarkService.key(name)).stream()
                .filter(other -> self == null || !other.getId().equals(self.getId()))
                .toList();
        String message = null;
        for (JournalLabel other : clashes) {
            if (other.getOwnerTeacherId() == null) {
                message = "Назву «%s» уже має мітка коледжу.".formatted(other.getName());
                break;
            }
            if (owner != null && other.isOwnedBy(owner)) {
                message = "Назву «%s» уже має ваша мітка.".formatted(other.getName());
                break;
            }
        }
        if (message == null && owner == null && !clashes.isEmpty()) {
            long teachers = clashes.stream().map(JournalLabel::getOwnerTeacherId).distinct().count();
            message = "Назву «%s» уже використовують власні мітки %d %s: оберіть іншу назву.".formatted(name,
                    teachers, UkrainianText.plural(teachers, "викладача", "викладачів", "викладачів"));
        }
        if (message != null) {
            new FieldErrors().add("name", message).throwIfAny();
        }
    }

    private JournalLabel findOwned(UUID owner, UUID id) {
        JournalLabel label = labels.findById(id).orElseThrow(() -> NotFoundException.of("Мітку", id));
        if (owner == null) {
            if (label.getOwnerTeacherId() != null) {
                throw NotFoundException.of("Мітку", id);
            }
            return label;
        }
        if (label.getOwnerTeacherId() == null) {
            throw JournalProblems.notOwner(COLLEGE_READ_ONLY);
        }
        if (!label.isOwnedBy(owner)) {
            throw NotFoundException.of("Мітку", id);
        }
        return label;
    }
}
