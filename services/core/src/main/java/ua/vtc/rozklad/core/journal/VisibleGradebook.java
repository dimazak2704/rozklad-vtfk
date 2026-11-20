package ua.vtc.rozklad.core.journal;

import java.util.Objects;

/**
 * A gradebook a teacher sees and in which role (design §11.2: owner, substitute on own pairs, curator of the
 * group). The role is the most capable one when several apply; ADMIN is never returned here (it is an account role,
 * not a relation to the gradebook).
 */
public record VisibleGradebook(GradebookRef gradebook, GradebookRole role) {

    public VisibleGradebook {
        Objects.requireNonNull(gradebook, "gradebook");
        Objects.requireNonNull(role, "role");
    }
}
