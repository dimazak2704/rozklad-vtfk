package ua.vtc.rozklad.core.assist.web;

import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.assist.internal.AssistDtos.PurposesDto;
import ua.vtc.rozklad.core.assist.internal.AssistDtos.PurposesUpdate;
import ua.vtc.rozklad.core.assist.internal.AssistOverview;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * {@code /api/admin/assist/purposes} (ADMIN): the AI switch of every purpose with its mode. The PUT carries the
 * list {@code version} it read; a stale one is 409 {@code ASSIST_PURPOSES_CHANGED}. Purposes not listed keep their
 * switch.
 */
@RestController
@RequestMapping("/api/admin/assist/purposes")
class AdminAssistPurposeController {

    private final AssistOverview overview;

    AdminAssistPurposeController(AssistOverview overview) {
        this.overview = overview;
    }

    @GetMapping
    PurposesDto list() {
        return overview.purposes();
    }

    @PutMapping
    PurposesDto update(@Valid @RequestBody PurposesUpdate update, CurrentUser user) {
        return overview.update(update, user.username());
    }
}
