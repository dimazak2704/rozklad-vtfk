package ua.vtc.rozklad.notification.substitution;

import java.util.Optional;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.notification.email.MailModels.SubstitutionMail;
import ua.vtc.rozklad.notification.email.SubstitutionComparison;
import ua.vtc.rozklad.notification.substitution.SubstitutionRequest.Details;

/** Compares two letters of a change by {@link SubstitutionTexts}, like two states of the request. */
@Component
class SubstitutionMailComparison implements SubstitutionComparison {

    @Override
    public Optional<String> whatChanged(SubstitutionMail before, SubstitutionMail after) {
        Details was = details(before);
        Details now = details(after);
        return SubstitutionTexts.differs(was, now) ? Optional.of(SubstitutionTexts.changeSummary(was, now))
                : Optional.empty();
    }

    private static Details details(SubstitutionMail mail) {
        return new Details(mail.date(), mail.pair(), mail.pairTo() == null ? mail.pair() : mail.pairTo(),
                mail.startsAt(), mail.endsAt(), mail.groupCode(), mail.subgroup(), mail.disciplineName(),
                mail.changeKind() == null ? null : ChangeKind.valueOf(mail.changeKind()),
                mail.originalDisciplineName(), mail.originalTeacherName(), mail.reasonCode(), mail.roomName());
    }
}
