package ua.vtc.rozklad.core.curator.web;

import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.GroupAccessDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessService;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * The curator's access panel (C-08, lane 3-3b; TEACHER, ADMIN by {@code /api/me/**}):
 * {@code GET /api/me/curator/groups/{groupId}/students/access} — the roster today with each student's way into the
 * cabinet (signed in, invited, no access, switched off), the latest claim code's state and whether the student has
 * the bot in a private chat. Not the caller's group: 404; auth unreachable: 503 {@code IDENTITY_UNAVAILABLE}. Never
 * cached: the states change on the students' phones.
 */
@RestController
class CuratorAccessController {

    private final StudentAccessService access;

    CuratorAccessController(StudentAccessService access) {
        this.access = access;
    }

    @GetMapping("/api/me/curator/groups/{groupId}/students/access")
    ResponseEntity<GroupAccessDto> panel(@PathVariable UUID groupId, CurrentUser user) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(access.panel(groupId, user));
    }
}
