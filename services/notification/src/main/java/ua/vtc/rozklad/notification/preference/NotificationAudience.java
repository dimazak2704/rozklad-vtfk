package ua.vtc.rozklad.notification.preference;

import java.util.Collection;
import java.util.EnumSet;
import java.util.Set;
import ua.vtc.rozklad.notification.config.Roles;

/** Who a kind is for, and so whose settings list it. */
public enum NotificationAudience {
    /** An account linked to a teacher. */
    TEACHER,
    /** A teacher who curates a group (the web shows these kinds only to curators: {@code extensions.curatedGroups}). */
    CURATOR,
    /** The dispatchers: accounts with the role ADMIN. */
    ADMIN,
    /** An account linked to a student. */
    STUDENT,
    /** Anyone who signed in (a generated document is ready). */
    ANYONE,
    /** Whoever asked for it (the test letter); never listed. */
    SELF;

    /** The audiences whose kinds an account with these token roles may see and change. */
    public static Set<NotificationAudience> forRoles(Collection<String> roles) {
        Set<NotificationAudience> audiences = EnumSet.noneOf(NotificationAudience.class);
        if (roles.contains(Roles.TEACHER)) {
            audiences.add(TEACHER);
            audiences.add(CURATOR);
        }
        if (roles.contains(Roles.ADMIN)) {
            audiences.add(ADMIN);
        }
        if (roles.contains(Roles.STUDENT)) {
            audiences.add(STUDENT);
        }
        if (!audiences.isEmpty()) {
            audiences.add(ANYONE);
        }
        return audiences;
    }
}
