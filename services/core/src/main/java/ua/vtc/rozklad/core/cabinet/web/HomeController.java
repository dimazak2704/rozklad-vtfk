package ua.vtc.rozklad.core.cabinet.web;

import java.time.LocalDate;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.JournalOverviewDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.StaffHomeDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.StudentHomeDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeService;
import ua.vtc.rozklad.core.cabinet.internal.home.JournalOverviewService;

/**
 * The role homes (ROADMAP 3-6b, P-07, D-08): {@code GET /api/me/home} (TEACHER, ADMIN; matcher 6) with the teacher's
 * day and the curated groups, {@code GET /api/student/me/home} (STUDENT; matcher 7) with the student's day and
 * semester absences, and {@code GET /api/admin/journal/overview?date} (ADMIN; matcher 4), the college's journal fill.
 * The answers change by the minute and are personal, so nothing stores them.
 */
@RestController
class HomeController {

    private final HomeService homes;
    private final JournalOverviewService overviews;

    HomeController(HomeService homes, JournalOverviewService overviews) {
        this.homes = homes;
        this.overviews = overviews;
    }

    @GetMapping("/api/me/home")
    ResponseEntity<StaffHomeDto> staffHome() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(homes.staffHome());
    }

    @GetMapping("/api/student/me/home")
    ResponseEntity<StudentHomeDto> studentHome() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(homes.studentHome());
    }

    @GetMapping("/api/admin/journal/overview")
    ResponseEntity<JournalOverviewDto> journalOverview(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(overviews.overview(date));
    }
}
