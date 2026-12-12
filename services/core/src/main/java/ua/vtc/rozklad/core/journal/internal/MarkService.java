package ua.vtc.rozklad.core.journal.internal;

import static ua.vtc.rozklad.core.shared.persistence.EntityGuards.checkVersion;

import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.journal.JournalMark;
import ua.vtc.rozklad.core.journal.JournalMarkRepository;
import ua.vtc.rozklad.core.journal.JournalStructureChanged;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.MarkDto;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.MarkRequest;
import ua.vtc.rozklad.core.shared.error.ConflictException;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.persistence.EntityGuards;
import ua.vtc.rozklad.core.shared.text.UkrainianText;

/**
 * Довідник позначок журналу. {@code owner} null works with the college's marks (ADMIN), a teacher id with that
 * teacher's own marks. A code is unique case-insensitively among the marks a teacher sees (§11.6): a teacher cannot
 * take a college code, and the college cannot take a code a teacher already uses. Writers of either scope are
 * serialized by one advisory lock, so this check cannot race.
 */
@Service
@Transactional(readOnly = true)
public class MarkService {

    static final String BUILTIN_CODE = "Код вбудованої позначки не змінюється.";
    static final String BUILTIN_DELETE = "Вбудовану позначку не видаляють: її можна вимкнути.";
    static final String VALUE_REQUIRED = "Для режиму «своє значення» вкажіть число від 0 до 12.";
    static final String VALUE_FORBIDDEN = "Число вказують лише для режиму «своє значення».";
    static final String HOURS_FORBIDDEN = "Години вказують лише для позначки пропуску.";
    static final String EXCUSED_FORBIDDEN = "Поважною причиною може бути лише позначка пропуску.";
    static final String COLLEGE_READ_ONLY = "Позначки коледжу змінює адміністратор.";

    private static final int POSITION_STEP = 10;
    private static final int MAX_POSITION = 9999;

    private final JournalMarkRepository marks;
    private final JournalEvents events;

    MarkService(JournalMarkRepository marks, JournalEvents events) {
        this.marks = marks;
        this.events = events;
    }

    /** The college's marks (inactive included), by position and code. */
    public List<MarkDto> college() {
        return marks.findCollege().stream().map(MarkDto::of).toList();
    }

    /** The college's marks, then the teacher's own. */
    public List<MarkDto> visibleTo(UUID teacherId) {
        return marks.findVisibleTo(teacherId).stream().map(MarkDto::of).toList();
    }

    /** Marks by id (another teacher's that a gradebook's cells hold), flagged {@code foreign}. */
    public List<MarkDto> foreign(Collection<UUID> ids) {
        return ids.isEmpty() ? List.of() : marks.findAllById(ids).stream()
                .sorted(Comparator.comparing(JournalMark::getCode)).map(mark -> MarkDto.of(mark, true)).toList();
    }

    @Transactional
    public MarkDto create(UUID owner, MarkRequest request) {
        marks.lockDictionary();
        String code = request.code().strip();
        validate(request);
        checkCode(owner, null, code);
        JournalMark mark = new JournalMark(owner, code, request.meaning().strip());
        apply(request, mark, false);
        mark.setActive(request.active() == null || request.active());
        int last = owner == null ? marks.maxCollegePosition() : marks.maxOwnPosition(owner);
        mark.setPosition(request.position() != null ? request.position()
                : Math.min(MAX_POSITION, last + POSITION_STEP));
        marks.saveAndFlush(mark);
        return MarkDto.of(mark);
    }

    @Transactional
    public MarkDto update(UUID owner, UUID id, MarkRequest request) {
        marks.lockDictionary();
        JournalMark mark = findOwned(owner, id);
        checkVersion(mark, request.version());
        String code = request.code().strip();
        if (mark.isBuiltin() && !mark.getCode().equals(code)) {
            new FieldErrors().add("code", BUILTIN_CODE).throwIfAny();
        }
        validate(request);
        checkCode(owner, mark, code);
        mark.setCode(code);
        mark.setMeaning(request.meaning().strip());
        apply(request, mark, mark.isExcused());
        if (request.active() != null) {
            mark.setActive(request.active());
        }
        if (request.position() != null) {
            mark.setPosition(request.position());
        }
        marks.flush();
        // the mark's hours, average mode or excused flag may change the gradebooks that use it
        events.structureChanged(marks.findGradebooksUsing(mark.getId()), JournalStructureChanged.Reason.MARK_EDITED);
        return MarkDto.of(mark);
    }

    /** A mark used in entries cannot be deleted (409): switch it off instead. */
    @Transactional
    public void delete(UUID owner, UUID id, Long version) {
        marks.lockDictionary();
        JournalMark mark = findOwned(owner, id);
        checkVersion(mark, version);
        if (mark.isBuiltin()) {
            throw new ConflictException(BUILTIN_DELETE);
        }
        EntityGuards.deleteOrConflict(marks, mark, () -> "Позначку «%s» уже поставлено в журналах: її можна вимкнути."
                .formatted(mark.getCode()));
    }

    private static void validate(MarkRequest request) {
        FieldErrors errors = new FieldErrors();
        MarkAverageMode mode = mode(request);
        if (mode == MarkAverageMode.VALUE && request.numericValue() == null) {
            errors.add("numericValue", VALUE_REQUIRED);
        }
        if (mode != MarkAverageMode.VALUE && request.numericValue() != null) {
            errors.add("numericValue", VALUE_FORBIDDEN);
        }
        if (!absence(request) && request.absenceHours() != null) {
            errors.add("absenceHours", HOURS_FORBIDDEN);
        }
        if (!absence(request) && Boolean.TRUE.equals(request.excused())) {
            errors.add("excused", EXCUSED_FORBIDDEN);
        }
        errors.throwIfAny();
    }

    /** {@code excusedNow}: the flag kept when the request leaves it empty (an update; {@code false} on create). */
    private static void apply(MarkRequest request, JournalMark mark, boolean excusedNow) {
        mark.setAbsence(absence(request), request.absenceHours());
        boolean excused = request.excused() != null ? request.excused() : excusedNow;
        mark.setExcused(excused && mark.isAbsence());
        mark.setAverage(mode(request), request.numericValue());
        mark.setColorToken(request.colorToken());
    }

    private static boolean absence(MarkRequest request) {
        return Boolean.TRUE.equals(request.absence());
    }

    private static MarkAverageMode mode(MarkRequest request) {
        return request.averageMode() == null ? MarkAverageMode.IGNORE : request.averageMode();
    }

    /**
     * The code may not equal (case ignored) another mark the owner sees; a college code may not equal any
     * teacher's own code either, or that teacher would see two marks with one code.
     */
    private void checkCode(UUID owner, JournalMark self, String code) {
        List<JournalMark> clashes = marks.findAllByCodeKey(key(code)).stream()
                .filter(other -> self == null || !other.getId().equals(self.getId()))
                .toList();
        String message = null;
        for (JournalMark other : clashes) {
            if (other.getOwnerTeacherId() == null) {
                message = "Код «%s» уже має позначка коледжу «%s».".formatted(other.getCode(), other.getMeaning());
                break;
            }
            if (owner != null && other.isOwnedBy(owner)) {
                message = "Код «%s» уже має ваша позначка «%s».".formatted(other.getCode(), other.getMeaning());
                break;
            }
        }
        if (message == null && owner == null && !clashes.isEmpty()) {
            long teachers = clashes.stream().map(JournalMark::getOwnerTeacherId).distinct().count();
            message = "Код «%s» уже використовують власні позначки %d %s: оберіть інший код.".formatted(code,
                    teachers, UkrainianText.plural(teachers, "викладача", "викладачів", "викладачів"));
        }
        if (message != null) {
            new FieldErrors().add("code", message).throwIfAny();
        }
    }

    private JournalMark findOwned(UUID owner, UUID id) {
        JournalMark mark = marks.findById(id).orElseThrow(() -> NotFoundException.of("Позначку", id));
        if (owner == null) {
            // адміністратор тут веде лише позначки коледжу; власні позначки викладачів для нього не існують
            if (mark.getOwnerTeacherId() != null) {
                throw NotFoundException.of("Позначку", id);
            }
            return mark;
        }
        if (mark.getOwnerTeacherId() == null) {
            throw JournalProblems.notOwner(COLLEGE_READ_ONLY);
        }
        if (!mark.isOwnedBy(owner)) {
            throw NotFoundException.of("Позначку", id);
        }
        return mark;
    }

    static String key(String token) {
        return token.strip().toLowerCase(Locale.ROOT);
    }
}
