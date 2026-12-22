package ua.vtc.rozklad.notification.email;

/**
 * Hears that a letter finally failed although it was needed: the server refused the recipient, the attempts or the
 * max age ran out, and no other account of the same person got it. Implemented next to the substitutions, which can
 * tell the dispatcher; like {@link EmailRelevance}, so this package does not depend on them. Called outside a
 * transaction, possibly twice for one letter.
 */
public interface EmailUndelivered {

    /** @param reached an earlier letter about the same change went out to him, and its cancellation did not */
    void onUndelivered(EmailMessage message, boolean reached);
}
