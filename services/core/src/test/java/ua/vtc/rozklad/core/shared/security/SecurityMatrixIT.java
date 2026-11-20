package ua.vtc.rozklad.core.shared.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;

import jakarta.servlet.Filter;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.regex.Pattern;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.http.HttpMethod;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.mvc.method.RequestMappingInfo;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * The security matrix of core (diploma ROADMAP §5.3, DEC-41): every handler method + path pattern of core has
 * exactly one row in {@code src/test/resources/security-matrix/*.csv}
 * ({@code method,path,guest,STUDENT,TEACHER,ADMIN,SERVICE_NOTIFICATION,SERVICE_IMPORTER}, each cell
 * {@code 401|403|pass}), and each row is called with a token of every role.
 * <p>
 * The request runs the production filter chain and then stops in a terminal filter instead of the controller:
 * {@code pass} means the security chain let it through (neither 401 nor 403), and no handler runs, so the matrix
 * has no side effects and does not depend on data or on ownership checks inside the services. A new endpoint
 * without a row, a row without an endpoint, a duplicate row or a wrong cell fails the build. The method {@code *}
 * stands for a mapping without a method condition and is called with GET.
 */
@CoreIntegrationTest
class SecurityMatrixIT {

    static final String HEADER = "method,path,guest,STUDENT,TEACHER,ADMIN,SERVICE_NOTIFICATION,SERVICE_IMPORTER";
    static final List<String> ROLES = List.of("guest", "STUDENT", "TEACHER", "ADMIN", "SERVICE_NOTIFICATION",
            "SERVICE_IMPORTER");
    private static final Set<String> OUTCOMES = Set.of("401", "403", "pass");
    private static final String REACHED = "X-Security-Matrix";
    private static final String CORE_PACKAGE = "ua.vtc.rozklad.core.";
    private static final Pattern VARIABLE = Pattern.compile("\\{[^}]+}");
    /** A value for every path variable: ids are UUIDs, and a UUID is also a valid code, date-free segment. */
    private static final String SAMPLE = "0190f0a0-0000-7000-8000-00000000abcd";

    @Autowired
    private WebApplicationContext context;

    private MockMvc mvc;

    @BeforeEach
    void mockMvc() {
        // після ланцюжка безпеки запит зупиняється тут: контролер не виконується
        Filter terminal = (request, response, chain) -> {
            var http = (jakarta.servlet.http.HttpServletResponse) response;
            http.setStatus(200);
            http.setHeader(REACHED, "reached");
        };
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).addFilters(terminal).build();
    }

    @Test
    void everyEndpointHasExactlyOneRow() throws IOException {
        Map<String, Row> rows = rows();
        Set<String> endpoints = endpoints();

        Set<String> missing = new TreeSet<>(endpoints);
        missing.removeAll(rows.keySet());
        Set<String> stale = new TreeSet<>(rows.keySet());
        stale.removeAll(endpoints);

        assertThat(missing).as("endpoints without a row in security-matrix/*.csv (add one per lane file)")
                .isEmpty();
        assertThat(stale).as("rows of security-matrix/*.csv without an endpoint").isEmpty();
    }

    @Test
    void everyRoleGetsWhatItsRowSays() throws Exception {
        List<String> failures = new ArrayList<>();
        for (Row row : rows().values()) {
            for (int i = 0; i < ROLES.size(); i++) {
                String actual = outcome(row, token(ROLES.get(i)));
                if (!actual.equals(row.outcomes().get(i))) {
                    failures.add("%s %s as %s: expected %s, got %s (%s)".formatted(row.method(), row.path(),
                            ROLES.get(i), row.outcomes().get(i), actual, row.source()));
                }
            }
        }
        assertThat(failures).isEmpty();
    }

    /** Core's own token and a bare service token open nothing that a guest cannot open. */
    @Test
    void serviceTokensWithoutACoreRoleOpenOnlyPublicEndpoints() throws Exception {
        List<String> failures = new ArrayList<>();
        RequestPostProcessor core = TestJwts.user(UUID.randomUUID(), "service-account-rozklad-core", Roles.SERVICE,
                Roles.SERVICE_CORE);
        RequestPostProcessor bare = TestJwts.user(UUID.randomUUID(), "service-account-x", Roles.SERVICE);
        for (Row row : rows().values()) {
            boolean publicRow = "pass".equals(row.outcomes().getFirst());
            for (RequestPostProcessor token : List.of(core, bare)) {
                String actual = outcome(row, token);
                if (!publicRow && !"403".equals(actual)) {
                    failures.add(row.method() + " " + row.path() + ": a service token got " + actual);
                }
            }
        }
        assertThat(failures).isEmpty();
    }

    private String outcome(Row row, RequestPostProcessor token) throws Exception {
        HttpMethod method = "*".equals(row.method()) ? HttpMethod.GET : HttpMethod.valueOf(row.method());
        MockHttpServletRequestBuilder request = MockMvcRequestBuilders.request(method,
                VARIABLE.matcher(row.path()).replaceAll(SAMPLE));
        if (token != null) {
            request.with(token);
        }
        MockHttpServletResponse response = mvc.perform(request).andReturn().getResponse();
        if (response.getStatus() == 401 || response.getStatus() == 403) {
            return String.valueOf(response.getStatus());
        }
        return "reached".equals(response.getHeader(REACHED)) ? "pass" : "unexpected " + response.getStatus();
    }

    static RequestPostProcessor token(String role) {
        return switch (role) {
            case "guest" -> null;
            case "STUDENT" -> TestJwts.user(UUID.fromString("a0000000-0000-4000-8000-000000000101"), "student1",
                    Roles.STUDENT);
            case "TEACHER" -> TestJwts.teacher();
            case "ADMIN" -> TestJwts.admin();
            case "SERVICE_NOTIFICATION" -> TestJwts.service();
            case "SERVICE_IMPORTER" -> TestJwts.importerService();
            default -> throw new IllegalArgumentException(role);
        };
    }

    /** {@code METHOD path} of every handler of core (springdoc and actuator are covered by their own rules). */
    private Set<String> endpoints() {
        Set<String> endpoints = new TreeSet<>();
        for (RequestMappingHandlerMapping mapping : context.getBeansOfType(RequestMappingHandlerMapping.class)
                .values()) {
            for (Map.Entry<RequestMappingInfo, HandlerMethod> entry : mapping.getHandlerMethods().entrySet()) {
                if (!entry.getValue().getBeanType().getName().startsWith(CORE_PACKAGE)) {
                    continue;
                }
                Set<RequestMethod> methods = entry.getKey().getMethodsCondition().getMethods();
                for (String path : entry.getKey().getPatternValues()) {
                    if (methods.isEmpty()) {
                        endpoints.add("* " + path);
                    }
                    methods.forEach(method -> endpoints.add(method.name() + " " + path));
                }
            }
        }
        return endpoints;
    }

    static Map<String, Row> rows() throws IOException {
        Map<String, Row> rows = new LinkedHashMap<>();
        List<String> problems = new ArrayList<>();
        Resource[] files = new PathMatchingResourcePatternResolver().getResources("classpath*:security-matrix/*.csv");
        assertThat(files).as("security-matrix/*.csv on the test classpath").isNotEmpty();
        for (Resource file : files) {
            String name = file.getFilename();
            List<String> lines;
            try (InputStream in = file.getInputStream()) {
                lines = new String(in.readAllBytes(), StandardCharsets.UTF_8).lines().toList();
            }
            boolean header = false;
            for (int n = 0; n < lines.size(); n++) {
                String line = lines.get(n).strip();
                if (line.isEmpty() || line.startsWith("#")) {
                    continue;
                }
                String where = name + ":" + (n + 1);
                if (!header) {
                    if (!HEADER.equals(line)) {
                        problems.add(where + ": the first row must be the header " + HEADER);
                    }
                    header = true;
                    continue;
                }
                String[] cells = line.split(",", -1);
                if (cells.length != 2 + ROLES.size()) {
                    problems.add(where + ": expected " + (2 + ROLES.size()) + " cells: " + line);
                    continue;
                }
                List<String> outcomes = List.of(cells).subList(2, cells.length).stream().map(String::strip).toList();
                if (!OUTCOMES.containsAll(outcomes)) {
                    problems.add(where + ": cells must be 401, 403 or pass: " + line);
                    continue;
                }
                Row row = new Row(cells[0].strip(), cells[1].strip(), outcomes, where);
                Row previous = rows.putIfAbsent(row.key(), row);
                if (previous != null) {
                    problems.add(where + ": duplicate of " + previous.source() + " (" + row.key() + ")");
                }
            }
        }
        assertThat(problems).as("malformed security-matrix rows").isEmpty();
        return rows;
    }

    record Row(String method, String path, List<String> outcomes, String source) {

        String key() {
            return method + " " + path;
        }
    }
}
