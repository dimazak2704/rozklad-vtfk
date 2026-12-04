package ua.vtc.rozklad.notification.email;

/** Test access: forgets a remembered SMTP problem and its hold, so one test's failure does not leak into the next. */
public final class MailChannelReset {

    private MailChannelReset() {
    }

    public static void reset(MailChannel channel) {
        channel.recordSuccess();
    }
}
