package ua.vtc.rozklad.auth.seed;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.yaml.snakeyaml.Yaml;

/**
 * The demo students live in two places: {@code application.yml} (what auth seeds) and
 * {@code infra/dev/demo-users.env} (what the diploma seed and the scripts read to link and sign in). Their ids,
 * usernames and password variables must agree, or the seed links a student to an account that does not exist.
 * Passwords are only checked for presence, never printed.
 */
class DemoUsersEnvTest {

    private static final Path DEMO_USERS = Path.of("..", "..", "infra", "dev", "demo-users.env");

    @Test
    void everyDemoStudentOfTheEnvFileIsSeededWithTheSameIdAndUsername() throws IOException {
        Map<String, String> env = env();
        List<Map<String, Object>> students = demoAccounts().stream()
                .filter(account -> "STUDENT".equals(account.get("role"))).toList();

        assertThat(students).hasSize(3);
        for (int n = 1; n <= 3; n++) {
            String username = "student" + n;
            Map<String, Object> seeded = students.stream().filter(a -> username.equals(a.get("username")))
                    .findFirst().orElseThrow(() -> new AssertionError(username + " is not in application.yml"));
            assertThat(env.get("STUDENT" + n + "_USERNAME")).as("STUDENT%d_USERNAME", n).isEqualTo(username);
            assertThat(env.get("STUDENT" + n + "_ID")).as("STUDENT%d_ID", n).isEqualTo(seeded.get("id"));
            assertThat(seeded.get("password")).as("password of %s", username)
                    .isEqualTo("${STUDENT" + n + "_PASSWORD:}");
            assertThat(env.get("STUDENT" + n + "_PASSWORD")).as("STUDENT%d_PASSWORD is set", n).isNotBlank();
            assertThat(String.valueOf(seeded.get("email"))).endsWith("@demo.rozklad.local");
        }
    }

    @Test
    void theDemoIdsAreUnique() throws IOException {
        List<Object> ids = demoAccounts().stream().map(account -> account.get("id")).toList();

        assertThat(ids).doesNotHaveDuplicates();
    }

    private static Map<String, String> env() throws IOException {
        assertThat(DEMO_USERS).as("run from services/auth").exists();
        Map<String, String> values = new LinkedHashMap<>();
        for (String line : Files.readAllLines(DEMO_USERS, StandardCharsets.UTF_8)) {
            String trimmed = line.strip();
            int eq = trimmed.indexOf('=');
            if (!trimmed.startsWith("#") && eq > 0) {
                values.put(trimmed.substring(0, eq), trimmed.substring(eq + 1));
            }
        }
        return values;
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> demoAccounts() throws IOException {
        try (InputStream yml = DemoUsersEnvTest.class.getResourceAsStream("/application.yml")) {
            assertThat(yml).isNotNull();
            Map<String, Object> root = new Yaml().load(yml);
            Map<String, Object> app = (Map<String, Object>) root.get("app");
            Map<String, Object> auth = (Map<String, Object>) app.get("auth");
            Map<String, Object> seed = (Map<String, Object>) auth.get("demo-seed");
            return (List<Map<String, Object>>) seed.get("accounts");
        }
    }
}
