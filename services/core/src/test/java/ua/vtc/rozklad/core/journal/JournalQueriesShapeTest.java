package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;

import java.lang.reflect.Method;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.RecordComponent;
import java.lang.reflect.Type;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * The journal's read API and events carry ids, never names (ROADMAP 0b-1): no record reachable from
 * {@link JournalQueries} or the journal events has a text component a name could hide in.
 */
class JournalQueriesShapeTest {

    @Test
    void noRecordOfTheReadApiOrTheEventsHasATextComponent() {
        Set<Class<?>> records = new LinkedHashSet<>();
        for (Method method : JournalQueries.class.getMethods()) {
            collect(method.getGenericReturnType(), records);
        }
        collect(JournalEntriesChanged.class, records);
        collect(JournalStructureChanged.class, records);

        List<String> textual = new ArrayList<>();
        for (Class<?> type : records) {
            for (RecordComponent component : type.getRecordComponents()) {
                if (CharSequence.class.isAssignableFrom(component.getType())
                        || component.getType() == char.class || component.getType() == Character.class) {
                    textual.add(type.getSimpleName() + "." + component.getName());
                }
            }
        }

        assertThat(records).contains(GradebookRef.class, VisibleGradebook.class, GradeAggregate.class,
                StudentAbsence.class, PendingAttendance.class, FillStats.class, JournalEntriesChanged.class,
                JournalStructureChanged.class);
        assertThat(textual).isEmpty();
    }

    @Test
    void everyReturnedTypeIsARecordOrAnIdCollection() {
        for (Method method : JournalQueries.class.getMethods()) {
            Type returned = method.getGenericReturnType();
            assertThat(returned).as(method.getName()).isInstanceOf(ParameterizedType.class);
            Type element = ((ParameterizedType) returned).getActualTypeArguments()[0];
            assertThat(element instanceof Class<?> type && (type.isRecord() || type == java.util.UUID.class))
                    .as(method.getName() + " returns records or ids").isTrue();
        }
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
