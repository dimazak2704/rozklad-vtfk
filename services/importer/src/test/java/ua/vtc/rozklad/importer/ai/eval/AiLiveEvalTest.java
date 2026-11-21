package ua.vtc.rozklad.importer.ai.eval;

import static org.assertj.core.api.Assertions.assertThat;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import java.io.IOException;
import java.io.Writer;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.importer.ai.AiExtractionException;
import ua.vtc.rozklad.importer.ai.AiPriceTable;
import ua.vtc.rozklad.importer.ai.AiPurpose;
import ua.vtc.rozklad.importer.ai.AiRequest;
import ua.vtc.rozklad.importer.ai.AiResponse;
import ua.vtc.rozklad.importer.ai.AiUnavailableException;
import ua.vtc.rozklad.importer.ai.AnthropicAiAdapter;
import ua.vtc.rozklad.importer.ai.JsonSchemaCheck;
import ua.vtc.rozklad.importer.ai.purpose.AssistPrompts;
import ua.vtc.rozklad.importer.ai.purpose.AssistPurposeSpec;
import ua.vtc.rozklad.importer.config.AiProperties;
import ua.vtc.rozklad.importer.config.AiProperties.ModelPrice;

/**
 * The live eval of the assist purposes against the real Anthropic API (D-F4). Off by default; it costs money:
 * <pre>
 * ANTHROPIC_API_KEY=… mvn -q -pl services/importer -am test -Dtest=AiLiveEvalTest -Dai.live=true \
 *     -Dsurefire.failIfNoSpecifiedTests=false [-Dai.eval.purposes=NL_QUERY,TEXT_DRAFT] \
 *     [-Dai.eval.models=claude-haiku-5-5,claude-sonnet-5-5] [-Dai.eval.efforts=low,medium] \
 *     [-Dai.eval.variants=v1,v2,v3] [-Dai.eval.ceiling=claude-opus-5-5] [-Dai.eval.out=target/ai-eval]
 * </pre>
 * Every case of {@link EvalSuite} runs on every model × effort × prompt variant, plus the ceiling model (Opus 5.5,
 * effort medium, production prompt) for reference. The variant {@link AssistPrompts#VERSION} is the production
 * prompt (rules and task in the cached system prompt, the input alone in the user message); earlier versions are kept
 * for comparison in {@code src/test/resources/ai-eval/prompts/<version>}: {@code v1} is the 0b baseline (Ukrainian
 * rules as system, the task before the input in the user message), later ones have the production layout. The first
 * case of every configuration runs once more before the measured run (cold: grammar compilation, cache write). Each call goes through the production adapter (structured output,
 * adaptive thinking, cache control, server-side fallback where the model supports it) and is graded with the schema
 * and the case's checks. Results: {@code results.jsonl} (one line per call, with the answer) and {@code summary.md}
 * (accuracy, latency and cost per configuration) in {@code ai.eval.out}.
 */
class AiLiveEvalTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String VARIANTS = "ai-eval/prompts/";
    private static final String BASELINE = VARIANTS + "v1";
    private static final int ATTEMPTS = 3;

    record Config(String model, String effort, String variant) {
        String label() {
            return model.replace("claude-", "") + " · " + effort + " · " + variant;
        }
    }

    record Outcome(AiPurpose purpose, Config config, String caseId, boolean passed, int checks, int failedChecks,
                   List<String> failures, String stop, String servedBy, long latencyMs, int retries, long inputTokens,
                   long cacheWriteTokens, long cacheReadTokens, long outputTokens, BigDecimal costUsd,
                   JsonNode answer, String error) {
    }

    @Test
    @EnabledIfSystemProperty(named = "ai.live", matches = "true")
    void runTheEvalSetAgainstTheApi() throws Exception {
        String key = System.getenv("ANTHROPIC_API_KEY");
        assertThat(key).as("ANTHROPIC_API_KEY for the live eval").isNotBlank();
        List<AiPurpose> purposes = list("ai.eval.purposes", null).stream().map(AiPurpose::valueOf).toList();
        if (purposes.isEmpty()) {
            purposes = EvalSuite.purposes();
        }
        List<Config> configs = new ArrayList<>();
        for (String model : list("ai.eval.models", "claude-haiku-5-5,claude-sonnet-5-5")) {
            for (String effort : list("ai.eval.efforts", "low,medium")) {
                for (String variant : list("ai.eval.variants", AssistPrompts.VERSION)) {
                    configs.add(new Config(model, effort, variant));
                }
            }
        }
        String ceiling = System.getProperty("ai.eval.ceiling", "claude-opus-5-5");
        if (!ceiling.isBlank() && !"none".equals(ceiling)) {
            configs.add(new Config(ceiling, "medium", AssistPrompts.VERSION));
        }
        Path out = Path.of(System.getProperty("ai.eval.out", "target/ai-eval"));
        Files.createDirectories(out);
        int threads = Integer.getInteger("ai.eval.threads", 6);

        AiPriceTable prices = new AiPriceTable(properties());
        AnthropicClient client = AnthropicOkHttpClient.builder().apiKey(key).timeout(Duration.ofSeconds(120))
                .maxRetries(0).build();
        List<Outcome> outcomes = new ArrayList<>();
        List<Outcome> cold = new ArrayList<>();
        try {
            AnthropicAiAdapter adapter = new AnthropicAiAdapter(client, Duration.ofSeconds(120));
            ExecutorService pool = Executors.newFixedThreadPool(threads);
            // прогрів: перший виклик схеми й промпту (компіляція граматики, запис кешу) — окремо, як «холодний»
            List<Future<Outcome>> warmUps = new ArrayList<>();
            for (AiPurpose purpose : purposes) {
                AssistPurposeSpec spec = AiEvalSetTest.spec(purpose);
                EvalSuite.EvalCase first = EvalSuite.cases(purpose).getFirst();
                for (Config config : configs) {
                    warmUps.add(pool.submit(() -> run(adapter, prices, spec, config, first)));
                }
            }
            for (Future<Outcome> warmUp : warmUps) {
                cold.add(warmUp.get());
            }
            List<Future<Outcome>> futures = new ArrayList<>();
            for (AiPurpose purpose : purposes) {
                AssistPurposeSpec spec = AiEvalSetTest.spec(purpose);
                for (Config config : configs) {
                    for (EvalSuite.EvalCase evalCase : EvalSuite.cases(purpose)) {
                        futures.add(pool.submit(() -> run(adapter, prices, spec, config, evalCase)));
                    }
                }
            }
            for (Future<Outcome> future : futures) {
                outcomes.add(future.get());
            }
            pool.shutdown();
        } finally {
            client.close();
        }
        writeResults(out.resolve("results.jsonl"), outcomes);
        writeResults(out.resolve("cold.jsonl"), cold);
        Files.writeString(out.resolve("summary.md"), summary(purposes, configs, outcomes, cold),
                StandardCharsets.UTF_8);
        assertThat(outcomes).as("some calls answered").anyMatch(o -> o.error() == null);
    }

    /**
     * Grades stored answers again with the current checks, without calls: {@code -Dai.eval.regrade=<dir>[,<dir>]}
     * reads {@code results.jsonl} and {@code cold.jsonl} of earlier runs and writes {@code summary.md} into
     * {@code ai.eval.out}. Use it after a check is fixed, so every configuration is judged by the same rules.
     */
    @Test
    @EnabledIfSystemProperty(named = "ai.eval.regrade", matches = ".+")
    void regradeStoredAnswers() throws Exception {
        List<Outcome> outcomes = new ArrayList<>();
        List<Outcome> cold = new ArrayList<>();
        for (String dir : list("ai.eval.regrade", null)) {
            outcomes.addAll(regrade(Path.of(dir, "results.jsonl")));
            cold.addAll(regrade(Path.of(dir, "cold.jsonl")));
        }
        List<AiPurpose> purposes = EvalSuite.purposes().stream()
                .filter(p -> outcomes.stream().anyMatch(o -> o.purpose() == p)).toList();
        List<Config> configs = outcomes.stream().map(Outcome::config).distinct()
                .sorted(java.util.Comparator.comparing(Config::model).thenComparing(Config::effort)
                        .thenComparing(Config::variant)).toList();
        Path out = Path.of(System.getProperty("ai.eval.out", "target/ai-eval"));
        Files.createDirectories(out);
        writeResults(out.resolve("results.jsonl"), outcomes);
        writeResults(out.resolve("cold.jsonl"), cold);
        Files.writeString(out.resolve("summary.md"), summary(purposes, configs, outcomes, cold),
                StandardCharsets.UTF_8);
        assertThat(outcomes).isNotEmpty();
    }

    private static List<Outcome> regrade(Path file) throws IOException {
        List<Outcome> outcomes = new ArrayList<>();
        if (!Files.exists(file)) {
            return outcomes;
        }
        for (String line : Files.readAllLines(file, StandardCharsets.UTF_8)) {
            if (line.isBlank()) {
                continue;
            }
            JsonNode row = JSON.readTree(line);
            AiPurpose purpose = AiPurpose.valueOf(row.get("purpose").asString());
            Config config = new Config(row.get("model").asString(), row.get("effort").asString(),
                    row.get("variant").asString());
            EvalSuite.EvalCase evalCase = EvalSuite.cases(purpose).stream()
                    .filter(c -> c.id().equals(row.get("case").asString())).findFirst().orElseThrow();
            JsonNode stored = row.get("answer");
            JsonNode answer = stored == null || stored.isNull() ? null : stored;
            int checks = evalCase.checks().size();
            List<String> failures = new ArrayList<>();
            String stop = row.get("stop").asString();
            if (answer == null) {
                failures.add("ERROR".equals(stop) ? "call failed" : "stop " + stop);
            } else {
                List<String> schema = JsonSchemaCheck.violations(answer, AiEvalSetTest.spec(purpose).schema());
                if (!schema.isEmpty()) {
                    failures.add("schema " + schema);
                }
                failures.addAll(evalCase.grade(answer));
            }
            int failedChecks = answer == null ? checks : Math.min(checks, (int) failures.stream()
                    .filter(f -> !f.startsWith("schema")).count());
            JsonNode error = row.get("error");
            JsonNode servedBy = row.get("servedBy");
            outcomes.add(new Outcome(purpose, config, evalCase.id(), failures.isEmpty(), checks, failedChecks,
                    failures, stop, servedBy == null || servedBy.isNull() ? null : servedBy.asString(),
                    row.get("latencyMs").asLong(), row.get("retries").asInt(), row.get("inputTokens").asLong(),
                    row.get("cacheWriteTokens").asLong(), row.get("cacheReadTokens").asLong(),
                    row.get("outputTokens").asLong(), row.get("costUsd").decimalValue(), answer,
                    error == null || error.isNull() ? null : error.asString()));
        }
        return outcomes;
    }

    private static Outcome run(AnthropicAiAdapter adapter, AiPriceTable prices, AssistPurposeSpec spec, Config config,
                               EvalSuite.EvalCase evalCase) throws InterruptedException {
        AiRequest request = request(spec, config, evalCase.input());
        int checks = evalCase.checks().size();
        AiResponse response = null;
        long latency = 0;
        int retries = 0;
        String error = null;
        for (int attempt = 1; attempt <= ATTEMPTS; attempt++) {
            long start = System.nanoTime();
            try {
                response = adapter.complete(request);
                latency = (System.nanoTime() - start) / 1_000_000;
                error = null;
                break;
            } catch (AiExtractionException e) {
                // відмова API через параметри запиту — повтор не допоможе
                error = e.getMessage();
                break;
            } catch (AiUnavailableException e) {
                error = e.getMessage();
                retries = attempt;
                // перевантаження або ліміт — повторюємо з паузою, латентність міряємо за вдалою спробою
                Thread.sleep(2000L * attempt);
            }
        }
        if (response == null) {
            return new Outcome(spec.purpose(), config, evalCase.id(), false, checks, checks, List.of("call failed"),
                    "ERROR", null, 0, retries, 0, 0, 0, 0, BigDecimal.ZERO, null, error);
        }
        long cacheWrite = response.attempts().stream().mapToLong(AiResponse.Attempt::cacheWriteTokens).sum();
        long cacheRead = response.attempts().stream().mapToLong(AiResponse.Attempt::cacheReadTokens).sum();
        long uncached = response.attempts().stream().mapToLong(AiResponse.Attempt::inputTokens).sum();
        BigDecimal cost = prices.cost(response.attempts());
        List<String> failures = new ArrayList<>();
        JsonNode answer = null;
        if (response.stop() != AiResponse.Stop.COMPLETE) {
            failures.add("stop " + response.stop());
        } else {
            try {
                answer = JSON.readTree(response.text());
                List<String> schema = JsonSchemaCheck.violations(answer, spec.schema());
                if (!schema.isEmpty()) {
                    failures.add("schema " + schema);
                }
                failures.addAll(evalCase.grade(answer));
            } catch (RuntimeException e) {
                failures.add("not JSON");
            }
        }
        int failedChecks = answer == null ? checks : Math.min(checks, (int) failures.stream()
                .filter(f -> !f.startsWith("schema")).count());
        return new Outcome(spec.purpose(), config, evalCase.id(), failures.isEmpty(), checks, failedChecks, failures,
                response.stop().name(), response.model(), latency, retries, uncached, cacheWrite, cacheRead,
                response.outputTokens(), cost, answer, null);
    }

    static AiRequest request(AssistPurposeSpec spec, Config config, JsonNode input) {
        String json = JSON.writeValueAsString(input);
        String system;
        String instruction;
        if ("v1".equals(config.variant())) {
            system = AssistPrompts.read(BASELINE, "SYSTEM");
            instruction = AssistPrompts.read(BASELINE, spec.purpose().name()).strip() + "\n\n<input>\n" + json
                    + "\n</input>";
        } else if (AssistPrompts.VERSION.equals(config.variant())) {
            system = spec.system();
            instruction = spec.instruction(json);
        } else {
            // попередня версія у форматі поточної: правила й завдання в системному промпті
            system = AssistPrompts.system(VARIANTS + config.variant(), spec.purpose());
            instruction = spec.instruction(json);
        }
        long maxTokens = spec.maxTokens() == null ? 16000 : spec.maxTokens();
        return new AiRequest(spec.purpose(), config.model(), system, List.of(), instruction, spec.schema(), maxTokens,
                config.effort(), AiProperties.DEFAULT_SERVER_FALLBACK_MODELS.contains(config.model()));
    }

    /** List prices of the models in the eval and of the server-side fallback targets (USD per million tokens). */
    static AiProperties properties() {
        Map<String, ModelPrice> prices = new LinkedHashMap<>();
        prices.put("claude-haiku-5-5", price("0.10", "0.50"));
        prices.put("claude-sonnet-5-5", price("2.00", "10.00"));
        prices.put("claude-sonnet-5", price("2.00", "10.00"));
        prices.put("claude-opus-5-5", price("4.00", "20.00"));
        prices.put("claude-opus-5", price("5.00", "25.00"));
        prices.put("claude-opus-4-8", price("5.00", "25.00"));
        return new AiProperties("", "fake", null, "claude-haiku-5-5", "claude-sonnet-5-5", BigDecimal.ONE,
                Duration.ofSeconds(60), 0, "low", "medium", 16000, prices, price("10.00", "50.00"), null, false);
    }

    private static ModelPrice price(String in, String out) {
        return new ModelPrice(new BigDecimal(in), new BigDecimal(out), null, null, null);
    }

    private static List<String> list(String property, String fallback) {
        String value = System.getProperty(property, fallback);
        if (value == null || value.isBlank()) {
            return List.of();
        }
        return Arrays.stream(value.split(",")).map(String::strip).filter(s -> !s.isEmpty()).toList();
    }

    private static void writeResults(Path file, List<Outcome> outcomes) throws IOException {
        try (Writer writer = Files.newBufferedWriter(file, StandardCharsets.UTF_8)) {
            for (Outcome o : outcomes) {
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("purpose", o.purpose().name());
                row.put("model", o.config().model());
                row.put("effort", o.config().effort());
                row.put("variant", o.config().variant());
                row.put("case", o.caseId());
                row.put("passed", o.passed());
                row.put("checks", o.checks());
                row.put("failedChecks", o.failedChecks());
                row.put("failures", o.failures());
                row.put("stop", o.stop());
                row.put("servedBy", o.servedBy());
                row.put("latencyMs", o.latencyMs());
                row.put("retries", o.retries());
                row.put("inputTokens", o.inputTokens());
                row.put("cacheWriteTokens", o.cacheWriteTokens());
                row.put("cacheReadTokens", o.cacheReadTokens());
                row.put("outputTokens", o.outputTokens());
                row.put("costUsd", o.costUsd());
                row.put("answer", o.answer());
                row.put("error", o.error());
                writer.write(JSON.writeValueAsString(row));
                writer.write('\n');
            }
        }
    }

    static String summary(List<AiPurpose> purposes, List<Config> configs, List<Outcome> outcomes,
                          List<Outcome> cold) {
        StringBuilder md = new StringBuilder("# Live eval summary\n\n");
        BigDecimal total = java.util.stream.Stream.concat(outcomes.stream(), cold.stream()).map(Outcome::costUsd)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        md.append("Measured calls: ").append(outcomes.size()).append(", warm-up calls: ").append(cold.size())
                .append(", total cost $").append(total.setScale(4, RoundingMode.HALF_UP)).append(".\n\n");
        for (AiPurpose purpose : purposes) {
            md.append("## ").append(purpose.name()).append("\n\n")
                    .append("| Model · effort · prompt | Cases passed | Checks passed | p50 ms | p95 ms | Cold ms | Mean in/out tokens | "
                            + "Cache read | $ per call | Errors |\n|---|---|---|---|---|---|---|---|---|---|\n");
            for (Config config : configs) {
                List<Outcome> rows = outcomes.stream()
                        .filter(o -> o.purpose() == purpose && o.config().equals(config)).toList();
                if (rows.isEmpty()) {
                    continue;
                }
                long passed = rows.stream().filter(Outcome::passed).count();
                int checks = rows.stream().mapToInt(Outcome::checks).sum();
                int failed = rows.stream().mapToInt(Outcome::failedChecks).sum();
                List<Long> latencies = rows.stream().filter(o -> o.error() == null).map(Outcome::latencyMs).sorted()
                        .toList();
                BigDecimal cost = rows.stream().map(Outcome::costUsd).reduce(BigDecimal.ZERO, BigDecimal::add)
                        .divide(BigDecimal.valueOf(rows.size()), 6, RoundingMode.HALF_UP);
                long in = rows.stream().mapToLong(o -> o.inputTokens() + o.cacheWriteTokens() + o.cacheReadTokens())
                        .sum() / rows.size();
                long outTokens = rows.stream().mapToLong(Outcome::outputTokens).sum() / rows.size();
                long cacheRead = rows.stream().mapToLong(Outcome::cacheReadTokens).sum() / rows.size();
                long errors = rows.stream().filter(o -> o.error() != null).count();
                md.append("| ").append(config.label()).append(" | ").append(passed).append('/').append(rows.size())
                        .append(" | ").append(percent(checks - failed, checks)).append(" | ")
                        .append(percentile(latencies, 50)).append(" | ").append(percentile(latencies, 95)).append(" | ")
                        .append(cold.stream().filter(o -> o.purpose() == purpose && o.config().equals(config))
                                .mapToLong(Outcome::latencyMs).findFirst().orElse(0)).append(" | ")
                        .append(in).append(" / ").append(outTokens).append(" | ").append(cacheRead).append(" | ")
                        .append(cost.toPlainString()).append(" | ").append(errors).append(" |\n");
            }
            md.append("\nFailed cases:\n\n");
            outcomes.stream().filter(o -> o.purpose() == purpose && !o.passed())
                    .collect(Collectors.groupingBy(o -> o.config().label() + " — " + o.caseId(), LinkedHashMap::new,
                            Collectors.toList()))
                    .forEach((label, rows) -> md.append("- ").append(label).append(": ")
                            .append(String.join("; ", rows.getFirst().failures())).append('\n'));
            md.append('\n');
        }
        return md.toString();
    }

    private static String percent(int part, int whole) {
        return whole == 0 ? "-" : (part * 1000 / whole) / 10.0 + " %";
    }

    private static long percentile(List<Long> sorted, int p) {
        if (sorted.isEmpty()) {
            return 0;
        }
        int index = (int) Math.ceil(p / 100.0 * sorted.size()) - 1;
        return sorted.get(Math.max(0, Math.min(index, sorted.size() - 1)));
    }
}
