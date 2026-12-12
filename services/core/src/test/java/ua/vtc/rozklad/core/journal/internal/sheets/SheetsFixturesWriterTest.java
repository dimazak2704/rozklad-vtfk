package ua.vtc.rozklad.core.journal.internal.sheets;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;

/**
 * Writes the committed synthetic Sheets journals ({@code testdata/sheets/*.xlsx}) from {@link SheetsFixtures}, for
 * manual checks and the web wizard's fixtures. Off by default (POI stamps the time into a file); run after changing
 * a fixture: {@code mvn -q -pl services/core -am test -Dtest=SheetsFixturesWriterTest -Dsheets.fixtures.write=true
 * -Dsurefire.failIfNoSpecifiedTests=false}.
 */
class SheetsFixturesWriterTest {

    @Test
    @EnabledIfSystemProperty(named = "sheets.fixtures.write", matches = "true")
    void writesTheFixtures() throws IOException {
        Files.createDirectories(SheetsFixtures.DIR);
        SheetsFixtures.Semester semester = SheetsFixtures.semester(1, 20);
        Files.write(SheetsFixtures.DIR.resolve("01-clean.xlsx"),
                SheetsFixtures.journal(semester, SheetsFixtures.Mess.CLEAN, 1).xlsx());
        Files.write(SheetsFixtures.DIR.resolve("02-swaps-and-cancellations.xlsx"),
                SheetsFixtures.journal(semester, new SheetsFixtures.Mess(3, 2, 2, false, false, false, false), 2)
                        .xlsx());
        Files.write(SheetsFixtures.DIR.resolve("03-messy-names-month-band.xlsx"),
                SheetsFixtures.journal(semester, new SheetsFixtures.Mess(2, 1, 1, true, true, true, false), 3)
                        .xlsx());
        Files.write(SheetsFixtures.DIR.resolve("04-us-dates.xlsx"),
                SheetsFixtures.journal(semester, new SheetsFixtures.Mess(1, 0, 0, false, false, false, true), 4)
                        .xlsx());

        assertThat(SheetsFixtures.DIR.resolve("01-clean.xlsx")).exists();
    }
}
