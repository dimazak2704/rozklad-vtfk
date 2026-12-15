package ua.vtc.rozklad.notification.email;

/** Whom an intent addresses: the account linked to a teacher, every office account (ADMIN and DISPATCHER), or one account. */
public enum EmailNoticeTarget {
    TEACHER,
    ADMINS,
    ACCOUNT
}
