package ua.vtc.rozklad.core.rating.internal;

import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.rating.RatingCoefficients;
import ua.vtc.rozklad.core.rating.RatingQueries;
import ua.vtc.rozklad.core.rating.RatingScheme;

/** {@link RatingQueries} over the stored formula and coefficients. */
@Service
@Transactional(readOnly = true)
class RatingQueriesService implements RatingQueries {

    private final RatingSchemeService schemes;
    private final RatingCoefficientService coefficients;

    RatingQueriesService(RatingSchemeService schemes, RatingCoefficientService coefficients) {
        this.schemes = schemes;
        this.coefficients = coefficients;
    }

    @Override
    public RatingScheme scheme() {
        return schemes.scheme();
    }

    @Override
    public RatingCoefficients coefficient(UUID semesterId, UUID specialtyId, int course) {
        return coefficients.coefficients(semesterId, specialtyId, course);
    }
}
