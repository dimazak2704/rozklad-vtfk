package ua.vtc.rozklad.core.rating.web;

import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.ExtraTypesDto;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.ExtraTypesUpdate;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraTypeService;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * {@code /api/admin/rating/extra-types} (ADMIN, R-03): the catalogue of achievements that earn extra points, read
 * and replaced as a whole list with its {@code version} (409 {@code RATING_EXTRA_TYPES_CHANGED} when stale, 400 with
 * field errors under {@code types[i].}).
 */
@RestController
@RequestMapping("/api/admin/rating/extra-types")
class AdminExtraTypeController {

    private final ExtraTypeService types;

    AdminExtraTypeController(ExtraTypeService types) {
        this.types = types;
    }

    @GetMapping
    ExtraTypesDto get() {
        return types.get();
    }

    @PutMapping
    ExtraTypesDto update(@Valid @RequestBody ExtraTypesUpdate update, CurrentUser user) {
        return types.update(update, user.username());
    }
}
