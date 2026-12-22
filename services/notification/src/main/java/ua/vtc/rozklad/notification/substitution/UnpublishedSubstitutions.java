package ua.vtc.rozklad.notification.substitution;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import ua.vtc.rozklad.notification.substitution.SubstitutionRequest.Details;

/**
 * A teacher's substitutions that no published order has yet. core's schedule shows a change only once it is published,
 * but the teacher has already agreed to lead the lesson, so the bot adds it to his own day, as his cabinet does.
 * Only for the teacher himself: nobody else may see a decision before its order.
 */
@Component
public class UnpublishedSubstitutions {

    private final SubstitutionRequestRepository requests;

    UnpublishedSubstitutions(SubstitutionRequestRepository requests) {
        this.requests = requests;
    }

    @Transactional(readOnly = true)
    public Day of(UUID teacherId, LocalDate date) {
        List<SubstitutionRequest> found = requests.findUnpublished(teacherId, date);
        return new Day(
                found.stream().filter(SubstitutionRequest::isCountedOnByTeacher).map(Entry::of).toList(),
                found.stream().filter(SubstitutionRequest::isPending).map(Entry::of).toList());
    }

    /**
     * @param agreed  the teacher leads them: a notice he has not refused or a confirmed request
     * @param waiting requests he has not answered yet
     */
    public record Day(List<Entry> agreed, List<Entry> waiting) {

        public static final Day NONE = new Day(List.of(), List.of());
    }

    public record Entry(UUID changeId, Details details) {

        static Entry of(SubstitutionRequest request) {
            return new Entry(request.getChangeId(), request.details());
        }
    }
}
