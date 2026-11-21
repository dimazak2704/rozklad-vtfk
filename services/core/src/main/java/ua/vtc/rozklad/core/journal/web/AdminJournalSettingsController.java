package ua.vtc.rozklad.core.journal.web;

import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.journal.internal.GradeScaleService;
import ua.vtc.rozklad.core.journal.internal.JournalSettingsDtos.DisciplineGradeScaleDto;
import ua.vtc.rozklad.core.journal.internal.JournalSettingsDtos.DisciplineGradeScaleRequest;
import ua.vtc.rozklad.core.journal.internal.JournalSettingsDtos.JournalSettingsDto;
import ua.vtc.rozklad.core.journal.internal.JournalSettingsDtos.JournalSettingsRequest;

/**
 * {@code /api/admin/journal}: the journal's college settings (default grade scale, group view, the rating's
 * conversion table; OWNER-FEEDBACK D-F1, D-F2) and the disciplines' default scales. Role ADMIN (matcher 4).
 */
@RestController
@RequestMapping("/api/admin/journal")
class AdminJournalSettingsController {

    private final GradeScaleService scales;

    AdminJournalSettingsController(GradeScaleService scales) {
        this.scales = scales;
    }

    @GetMapping("/settings")
    JournalSettingsDto settings() {
        return scales.settings();
    }

    @PutMapping("/settings")
    JournalSettingsDto updateSettings(@Valid @RequestBody JournalSettingsRequest request) {
        return scales.updateSettings(request);
    }

    @GetMapping("/discipline-grade-scales")
    List<DisciplineGradeScaleDto> disciplineScales() {
        return scales.disciplineScales();
    }

    @PutMapping("/discipline-grade-scales/{disciplineId}")
    DisciplineGradeScaleDto updateDisciplineScale(@PathVariable UUID disciplineId,
                                                  @Valid @RequestBody DisciplineGradeScaleRequest request) {
        return scales.updateDisciplineScale(disciplineId, request);
    }
}
