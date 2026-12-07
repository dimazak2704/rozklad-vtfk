package ua.vtc.rozklad.core.calendar.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.calendar.ShiftWindowRepository;
import ua.vtc.rozklad.core.calendar.internal.CalendarDtos.ShiftWindowDto;
import ua.vtc.rozklad.core.shared.error.FieldErrorDto;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

class ShiftWindowServiceTest {

    private final ShiftWindowRepository repository = mock(ShiftWindowRepository.class);
    private final ShiftWindowService service = new ShiftWindowService(repository);

    @Test
    void aRowWithSeveralBadFieldsReportsEveryField() {
        List<ShiftWindowDto> windows = fullWeek();
        windows.set(0, new ShiftWindowDto(3, 6, 0, 9));

        FieldValidationException error = catchThrowableOfType(FieldValidationException.class,
                () -> service.replace(windows));

        assertThat(error.getErrors()).extracting(FieldErrorDto::field)
                .containsExactlyInAnyOrder("[0].shift", "[0].weekday", "[0].firstPair", "[0].lastPair");
        verifyNoInteractions(repository);
    }

    @Test
    void missingFieldsOfARowAreAllReported() {
        List<ShiftWindowDto> windows = fullWeek();
        windows.set(3, new ShiftWindowDto(null, null, 2, null));

        FieldValidationException error = catchThrowableOfType(FieldValidationException.class,
                () -> service.replace(windows));

        assertThat(error.getErrors()).extracting(FieldErrorDto::field)
                .containsExactlyInAnyOrder("[3].shift", "[3].weekday", "[3].lastPair");
    }

    @Test
    void lastPairBeforeFirstAndRepeatedDayAreReported() {
        List<ShiftWindowDto> windows = fullWeek();
        windows.set(1, new ShiftWindowDto(1, 1, 5, 2));

        FieldValidationException error = catchThrowableOfType(FieldValidationException.class,
                () -> service.replace(windows));

        assertThat(error.getErrors()).extracting(FieldErrorDto::field)
                .containsExactlyInAnyOrder("[1].lastPair", "[1].weekday");
    }

    /** 10 правильних вікон: зміна 1 і 2 на кожен день пн–пт. */
    private static List<ShiftWindowDto> fullWeek() {
        List<ShiftWindowDto> windows = new ArrayList<>();
        for (int weekday = 1; weekday <= 5; weekday++) {
            windows.add(new ShiftWindowDto(1, weekday, 1, 4));
            windows.add(new ShiftWindowDto(2, weekday, 3, 8));
        }
        return windows;
    }
}
