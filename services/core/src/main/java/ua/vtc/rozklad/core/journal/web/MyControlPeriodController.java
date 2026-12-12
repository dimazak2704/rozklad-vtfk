package ua.vtc.rozklad.core.journal.web;

import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.journal.internal.ControlPeriodDtos.ComputationDto;
import ua.vtc.rozklad.core.journal.internal.ControlPeriodDtos.ComputationRequest;
import ua.vtc.rozklad.core.journal.internal.ControlPeriodService;

/**
 * {@code /api/me/journal/columns/{columnId}/computation}: how a control period (КП) column is computed, with each
 * student's breakdown, and its change by the owner or ADMIN (J-01). Roles TEACHER and ADMIN (matcher 6); the
 * gradebook role is resolved per request.
 */
@RestController
@RequestMapping("/api/me/journal/columns/{columnId}/computation")
class MyControlPeriodController {

    private final ControlPeriodService controlPeriods;

    MyControlPeriodController(ControlPeriodService controlPeriods) {
        this.controlPeriods = controlPeriods;
    }

    @GetMapping
    ComputationDto computation(@PathVariable UUID columnId) {
        return controlPeriods.computation(columnId);
    }

    @PutMapping
    ComputationDto update(@PathVariable UUID columnId, @Valid @RequestBody ComputationRequest request) {
        return controlPeriods.update(columnId, request);
    }
}
