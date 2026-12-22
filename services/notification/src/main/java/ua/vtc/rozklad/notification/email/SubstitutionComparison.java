package ua.vtc.rozklad.notification.email;

import java.util.Optional;
import ua.vtc.rozklad.notification.email.MailModels.SubstitutionMail;

/**
 * Port: what a teacher reads differently in two states of one change. The substitution module implements it, so a
 * letter that stands in for several says it in the same words as the letters and messages about one change.
 */
public interface SubstitutionComparison {

    /** «Нова аудиторія: 214 (була 6)», or empty when both read the same. */
    Optional<String> whatChanged(SubstitutionMail before, SubstitutionMail after);
}
