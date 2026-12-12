package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;

import java.lang.reflect.Method;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.RecordComponent;
import java.lang.reflect.Type;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.TreeSet;
import org.junit.jupiter.api.Test;

/**
 * What a student's journal read may carry as text (DEC-16): codes, legends, titles, the pair topic, a public
 * comment and the reason of a hand-set КП value (part of «як вийшла оцінка»), never a person's name or an author
 * ({@code updatedBy}). A new text component has to be added here on
 * purpose.
 */
class StudentJournalQueriesShapeTest {

    private static final Set<String> ALLOWED_TEXT = Set.of("Column.title", "Column.shortTitle", "Column.topic",
            "Cell.comment", "Mark.code", "Mark.meaning", "Mark.colorToken", "Label.name", "Label.meaning",
            "Label.colorToken", "Source.title", "Source.shortTitle", "ControlPeriodBreakdown.overrideReason");

    @Test
    void theOnlyTextComponentsAreTheAllowedOnes() {
        Set<Class<?>> records = new LinkedHashSet<>();
        for (Method method : StudentJournalQueries.class.getMethods()) {
            collect(method.getGenericReturnType(), records);
        }
        Set<String> textual = new TreeSet<>();
        for (Class<?> type : records) {
            for (RecordComponent component : type.getRecordComponents()) {
                if (CharSequence.class.isAssignableFrom(component.getType())) {
                    textual.add(type.getSimpleName() + "." + component.getName());
                }
            }
        }

        assertThat(records).contains(StudentGradebook.class, StudentGradebookEntries.class, StudentAbsence.class,
                GradebookRef.class, StudentGradebookEntries.Cell.class, StudentControlPeriod.class,
                StudentColumnExplanation.class, StudentAttendance.class);
        assertThat(textual).isEqualTo(new TreeSet<>(ALLOWED_TEXT));
    }

    private static void collect(Type type, Set<Class<?>> records) {
        if (type instanceof ParameterizedType parameterized) {
            for (Type argument : parameterized.getActualTypeArguments()) {
                collect(argument, records);
            }
            return;
        }
        if (type instanceof Class<?> clazz && clazz.isRecord() && records.add(clazz)) {
            for (RecordComponent component : clazz.getRecordComponents()) {
                collect(component.getGenericType(), records);
            }
        }
    }
}
