package ua.vtc.rozklad.core.search;

import java.util.Objects;
import java.util.UUID;

/**
 * One result of the private search (P-06).
 *
 * @param type      what the hit is
 * @param id        the gradebook, student or teacher id
 * @param label     the main text: discipline name, full student name, teacher's short name
 * @param sublabel  the muted detail: the group code, the teacher's full name; {@code null} when there is none
 * @param hint      the caller's relation shown on the right («куратор», «заміна»); {@code null} when plain
 * @param url       the web path the palette opens (always same-origin, starts with {@code /})
 * @param avatarUrl the signed photo URL ({@code identity.AvatarUrls}); {@code null} without a visible photo
 */
public record SearchHit(SearchHitType type, UUID id, String label, String sublabel, String hint, String url,
                        String avatarUrl) {

    public SearchHit {
        Objects.requireNonNull(type, "type");
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(label, "label");
        Objects.requireNonNull(url, "url");
        if (!url.startsWith("/")) {
            throw new IllegalArgumentException("url must be a same-origin path: " + url);
        }
    }

    public SearchHit withAvatar(String avatar) {
        return new SearchHit(type, id, label, sublabel, hint, url, avatar);
    }
}
