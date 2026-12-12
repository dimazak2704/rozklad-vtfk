package ua.vtc.rozklad.core.contingent.internal.roster;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;

/**
 * Writes the committed synthetic group lists ({@code testdata/rosters/*}, {@code web/e2e/fixtures/roster-messy.xlsx})
 * from {@link RosterFixtures}. Off by default (POI stamps the time into a file, so a rewrite always changes the
 * bytes); run after changing a fixture:
 * {@code mvn -q -pl services/core -am test -Dtest=RosterFixturesWriterTest -Droster.fixtures.write=true
 * -Dsurefire.failIfNoSpecifiedTests=false}.
 */
class RosterFixturesWriterTest {

    @Test
    @EnabledIfSystemProperty(named = "roster.fixtures.write", matches = "true")
    void writesTheFixtures() throws IOException {
        Files.createDirectories(RosterFixtures.DIR);
        for (RosterFixtures.Fixture fixture : RosterFixtures.all()) {
            Files.write(RosterFixtures.DIR.resolve(fixture.name()), fixture.bytes().get());
        }
        Files.createDirectories(RosterFixtures.E2E.getParent());
        Files.write(RosterFixtures.E2E, RosterFixtures.e2eMessy());

        assertThat(RosterFixtures.DIR.resolve("01-clean-split.xlsx")).exists();
        assertThat(RosterFixtures.E2E).exists();
    }
}
