package ua.vtc.rozklad.core.rating.web;

import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.rating.internal.RatingCoefficientService;
import ua.vtc.rozklad.core.rating.internal.RatingDtos.CoefficientsDto;
import ua.vtc.rozklad.core.rating.internal.RatingDtos.CoefficientsUpdate;
import ua.vtc.rozklad.core.rating.internal.RatingDtos.SchemeDto;
import ua.vtc.rozklad.core.rating.internal.RatingDtos.SchemeUpdate;
import ua.vtc.rozklad.core.rating.internal.RatingSchemeService;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * {@code /api/admin/rating/**} (ADMIN, R-01): the college's rating formula and the coefficients of a semester ×
 * specialty × course. PUTs carry the version they read (409 when stale); an invalid formula is 400 with field
 * errors under {@code scheme.}.
 */
@RestController
@RequestMapping("/api/admin/rating")
class AdminRatingController {

    private final RatingSchemeService schemes;
    private final RatingCoefficientService coefficients;

    AdminRatingController(RatingSchemeService schemes, RatingCoefficientService coefficients) {
        this.schemes = schemes;
        this.coefficients = coefficients;
    }

    @GetMapping("/scheme")
    SchemeDto scheme() {
        return schemes.get();
    }

    @PutMapping("/scheme")
    SchemeDto updateScheme(@Valid @RequestBody SchemeUpdate update, CurrentUser user) {
        return schemes.update(update, user.username());
    }

    @GetMapping("/coefficients")
    CoefficientsDto coefficients(@RequestParam UUID semesterId, @RequestParam UUID specialtyId,
                                 @RequestParam int course) {
        return coefficients.list(semesterId, specialtyId, course);
    }

    @PutMapping("/coefficients")
    CoefficientsDto updateCoefficients(@RequestParam UUID semesterId, @RequestParam UUID specialtyId,
                                       @RequestParam int course, @Valid @RequestBody CoefficientsUpdate update,
                                       CurrentUser user) {
        return coefficients.update(semesterId, specialtyId, course, update, user.username());
    }
}
