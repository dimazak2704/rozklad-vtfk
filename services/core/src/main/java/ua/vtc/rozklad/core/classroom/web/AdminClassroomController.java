package ua.vtc.rozklad.core.classroom.web;

import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.AdminOverviewDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.SettingsDto;
import ua.vtc.rozklad.core.classroom.internal.ClassroomDtos.SettingsUpdate;
import ua.vtc.rozklad.core.classroom.internal.ClassroomService;
import ua.vtc.rozklad.core.classroom.internal.ClassroomSettingsService;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * {@code /api/admin/classroom} (ADMIN; I-01): every class of the semester and the settings (name and section
 * templates, curator as co-teacher, provider). The settings PUT carries the {@code version} it read; a stale one is
 * 409 {@code CLASSROOM_SETTINGS_CHANGED}.
 */
@RestController
@RequestMapping("/api/admin/classroom")
class AdminClassroomController {

    private final ClassroomService classrooms;
    private final ClassroomSettingsService settings;

    AdminClassroomController(ClassroomService classrooms, ClassroomSettingsService settings) {
        this.classrooms = classrooms;
        this.settings = settings;
    }

    @GetMapping
    AdminOverviewDto overview(@RequestParam(required = false) UUID semesterId,
                              @RequestParam(required = false) UUID groupId) {
        return classrooms.overview(semesterId, groupId);
    }

    @GetMapping("/settings")
    SettingsDto settings() {
        return settings.read();
    }

    @PutMapping("/settings")
    SettingsDto update(@Valid @RequestBody SettingsUpdate update, CurrentUser user) {
        return settings.update(update, user.username());
    }
}
