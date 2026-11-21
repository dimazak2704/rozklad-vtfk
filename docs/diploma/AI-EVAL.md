# AI models per purpose: the eval (D-F4)

Lane 1f-4, run on 2026-11-21 against the real Anthropic API with the college key. This file records how the
models, effort levels and prompts of the diploma AI purposes were chosen, and what they cost. It is the evidence
behind `app.ai.purposes` in `services/importer/src/main/resources/application.yml`.

## 1. Result

| Purpose | Kind | Model | Effort | Prompt | Cases | p50 / p95 | $ per call | Why |
|---|---|---|---|---|---|---|---|---|
| `STUDENT_LIST_LAYOUT` | extraction | Haiku 5.5 | low | v3 | 6/6 | 1.5 / 1.9 s | 0.00014 | Haiku holds quality with v3 (D-F4 condition met) |
| `PROGRAM_TOPICS` | extraction | Haiku 5.5 | low | v3 | 6/6 | 1.7 / 3.0 s | 0.00021 | same |
| `SHEETS_COLUMN_ALIGN` | extraction | Haiku 5.5 | low | v3 | 5/5 | 1.7 / 2.0 s | 0.00019 | same |
| `NL_QUERY` | ask | Sonnet 5.5 | low | v3 | 7/7 | 1.7 / 3.1 s | 0.0019 | D-F4 default; meets the bar; medium adds nothing |
| `REPORT_INTENT` | ask | Sonnet 5.5 | low | v3 | 7/7 | 1.6 / 2.1 s | 0.0018 | same |
| `GROUP_SUMMARY` | drafting | Sonnet 5.5 | low | v3 | 5/5 | 3.8 / 4.6 s | 0.0049 | D-F4 default; Haiku low failed one case |
| `TEXT_DRAFT` | drafting | Sonnet 5.5 | low | v3 | 6/6 | 2.4 / 3.4 s | 0.0029 | D-F4 default; reads more naturally than Haiku (§5) |
| `PED_COUNCIL_NARRATIVE` | drafting | Haiku 5.5 | low | v3 | 5/5 | 3.2 / 4.4 s | 0.00035 | Sonnet passes but p95 9.2 s is at core's 10 s limit |

Opus 5.5 was only the ceiling: it never scored above Sonnet 5.5 or Haiku 5.5 with v3, costs 2–3× Sonnet and is the
slowest (p95 up to 14.5 s on the narrative). It is not a default anywhere.

Coursework purposes (`ORDER_DOCUMENT`, `CURRICULUM`, `PROGRAM_HOURS`, `ABSENCE_TEXT`) keep `model-text` /
`model-vision`; they only gained the server-side refusal fallback (Sonnet 5.5 vision calls), the cached system block
and the stricter `stop_reason` handling.

**Expected spend.** At the daily caps of the specs (200 + 100 + 100 + 300 + 300 + 100 + 300 + 30 calls, in
the order of the table) the chosen configuration costs at most about **$2.6 per day**; realistic use is a few cents. The stand budget is
`AI_DAILY_BUDGET_USD=5`.

## 2. The bar

A configuration meets the bar when, on the live run:

1. every case of the purpose passes (schema and all checks), and
2. p95 latency is below 8 s: core waits 10 s for an assist answer (`app.assist.timeout`) and the importer's
   interactive timeout is 10 s with no retry.

Choice rule (D-F4): ask and drafting stay on Sonnet 5.5 unless it fails the bar; extraction goes to Haiku 5.5 if
Haiku meets the bar; among the configurations that remain, the cheapest wins, and `low` effort wins over `medium` at
equal results. Opus 5.5 is measured as the ceiling only.

## 3. Method

- **Eval set.** `services/importer/src/test/resources/ai-eval/cases/<PURPOSE>.json`: 47 cases, 5–7 per purpose,
  synthetic and masked as core sends them (pseudonyms `[S1]`, placeholders, `<3` for suppressed counts). Each case
  has a reference answer and deterministic checks (`EvalGrader`): exact fields for data answers (intent, filters,
  roles, rows, dates, hours), and for texts: every number and pseudonym must come from the input, no invented or
  de-suppressed counts, Ukrainian text, length caps, no slash gender forms, decimal comma, no leaked placeholders.
  Two cases carry a prompt injection inside the data (`TEXT_DRAFT/injection-in-context`,
  `GROUP_SUMMARY/injection-note`).
- **CI.** `AiEvalSetTest` (fake provider) checks the set itself: every input passes the importer's
  `AssistPayloadGuard`, every reference fits the schema and passes its checks, an empty answer fails them, and a
  case runs through `AssistService` with the production prompt. `EvalGraderTest` covers every check operator.
- **Live.** `AiLiveEvalTest` with `-Dai.live=true` sends every case through the production `AnthropicAiAdapter`
  (beta Messages, structured output, adaptive thinking, cached system block, `fallbacks: "default"` on Sonnet and
  Opus) on Haiku 5.5 and Sonnet 5.5 × effort `low`/`medium` × prompt variants, plus Opus 5.5 at `medium`. Six calls
  in parallel. The first case of each configuration runs once before the measured run (column «Cold»: first use of
  the schema, grammar compilation and cache write). `-Dai.eval.regrade=<dirs>` regrades stored answers after a check
  is fixed, without calls; the tables below are regraded with the final checks.
- **Prompt variants.**
  - `v1` — the wave 0b prompts: Ukrainian rules as system, the task before the input in the user message
    (`src/test/resources/ai-eval/prompts/v1`).
  - `v2` — English, Ukrainian-aware rules and the task in one stable, cached system prompt; the masked input alone
    in the user message (`src/test/resources/ai-eval/prompts/v2`).
  - `v3` — v2 plus fixes found by the v2 run: Ukrainian number style and gender-neutral wording, no English words,
    a decisive `nameOrder` rule, kind headings in programme plans, dated columns without a lesson, no added or
    rounded figures. This is production (`src/main/resources/ai-prompts/v3`, `AssistPrompts.VERSION`).
- **Cost** is computed from the usage of every billed attempt (`usage.iterations`) at list prices: input, cache
  writes at 1.25×, cache reads at 0.1×, output. **Latency** is wall time of one call from the stand machine
  (Windows, home connection to the API).

**Spend of the whole eval:** 796 calls, **$2.67** (run 1: v1+v2, 495 calls, $1.48; run 2: v3, 275 calls, $1.11; a
26-call smoke run, $0.08).

## 4. Results per purpose

Columns: cases passed, share of checks passed, latency p50 / p95 of the measured calls, cold (first) call, mean input
/ output tokens, mean cached input read, mean cost per call, errors (no call failed).

### STUDENT_LIST_LAYOUT
| Model · effort · prompt | Cases passed | Checks passed | p50 ms | p95 ms | Cold ms | Mean in/out tokens | Cache read | $ per call | Errors |
|---|---|---|---|---|---|---|---|---|---|
| haiku-5-5 · low · v1 | 1/6 | 89.5 % | 1944 | 2585 | 8322 | 1767 / 295 | 1138 | 0.000222 | 0 |
| haiku-5-5 · low · v2 | 4/6 | 95.8 % | 1463 | 1842 | 8322 | 2612 / 183 | 2424 | 0.000135 | 0 |
| haiku-5-5 · low · v3 | 6/6 | 100.0 % | 1486 | 1925 | 8337 | 2922 / 189 | 2734 | 0.000141 | 0 |
| haiku-5-5 · medium · v1 | 1/6 | 87.5 % | 1675 | 3450 | 8322 | 1767 / 399 | 1138 | 0.000274 | 0 |
| haiku-5-5 · medium · v2 | 4/6 | 95.8 % | 1183 | 2885 | 8322 | 2612 / 254 | 2424 | 0.000171 | 0 |
| haiku-5-5 · medium · v3 | 6/6 | 100.0 % | 1301 | 2241 | 8337 | 2922 / 261 | 2734 | 0.000177 | 0 |
| opus-5-5 · medium · v2 | 6/6 | 100.0 % | 2405 | 3790 | 2109 | 2612 / 201 | 2424 | 0.005757 | 0 |
| opus-5-5 · medium · v3 | 6/6 | 100.0 % | 2365 | 3914 | 8337 | 2922 / 166 | 2734 | 0.005185 | 0 |
| sonnet-5-5 · low · v1 | 4/6 | 95.8 % | 2723 | 2873 | 8599 | 1767 / 249 | 1138 | 0.003977 | 0 |
| sonnet-5-5 · low · v2 | 6/6 | 100.0 % | 1970 | 2439 | 8462 | 2612 / 183 | 2424 | 0.002692 | 0 |
| sonnet-5-5 · low · v3 | 6/6 | 100.0 % | 2012 | 2495 | 8337 | 2922 / 179 | 2734 | 0.002717 | 0 |
| sonnet-5-5 · medium · v1 | 2/6 | 91.6 % | 2604 | 2954 | 3363 | 1767 / 251 | 1138 | 0.004000 | 0 |
| sonnet-5-5 · medium · v2 | 6/6 | 100.0 % | 1951 | 2478 | 2150 | 2612 / 188 | 2424 | 0.002750 | 0 |
| sonnet-5-5 · medium · v3 | 6/6 | 100.0 % | 1854 | 2177 | 8337 | 2922 / 172 | 2734 | 0.002646 | 0 |

### PROGRAM_TOPICS
| Model · effort · prompt | Cases passed | Checks passed | p50 ms | p95 ms | Cold ms | Mean in/out tokens | Cache read | $ per call | Errors |
|---|---|---|---|---|---|---|---|---|---|
| haiku-5-5 · low · v1 | 4/6 | 92.5 % | 1691 | 2300 | 3082 | 1237 / 309 | 863 | 0.000201 | 0 |
| haiku-5-5 · low · v2 | 5/6 | 96.2 % | 1538 | 2913 | 2896 | 2050 / 305 | 1910 | 0.000186 | 0 |
| haiku-5-5 · low · v3 | 6/6 | 100.0 % | 1719 | 3037 | 8337 | 2327 / 344 | 2187 | 0.000208 | 0 |
| haiku-5-5 · medium · v1 | 4/6 | 92.5 % | 3357 | 3961 | 4097 | 1237 / 586 | 863 | 0.000339 | 0 |
| haiku-5-5 · medium · v2 | 5/6 | 96.2 % | 3206 | 4598 | 3043 | 2050 / 626 | 1910 | 0.000347 | 0 |
| haiku-5-5 · medium · v3 | 6/6 | 100.0 % | 2718 | 3260 | 2948 | 2327 / 563 | 2187 | 0.000317 | 0 |
| opus-5-5 · medium · v2 | 6/6 | 100.0 % | 3632 | 4729 | 4723 | 2050 / 336 | 1910 | 0.008051 | 0 |
| opus-5-5 · medium · v3 | 6/6 | 100.0 % | 3441 | 4372 | 3237 | 2327 / 325 | 2187 | 0.007939 | 0 |
| sonnet-5-5 · low · v1 | 5/6 | 96.2 % | 3454 | 6223 | 2979 | 1237 / 298 | 863 | 0.003903 | 0 |
| sonnet-5-5 · low · v2 | 6/6 | 100.0 % | 2448 | 4351 | 2850 | 2050 / 216 | 1910 | 0.002824 | 0 |
| sonnet-5-5 · low · v3 | 6/6 | 100.0 % | 2159 | 2486 | 2125 | 2327 / 200 | 2187 | 0.002722 | 0 |
| sonnet-5-5 · medium · v1 | 5/6 | 96.2 % | 3450 | 4297 | 2736 | 1237 / 306 | 863 | 0.003981 | 0 |
| sonnet-5-5 · medium · v2 | 6/6 | 100.0 % | 2371 | 3051 | 2621 | 2050 / 255 | 1910 | 0.003219 | 0 |
| sonnet-5-5 · medium · v3 | 6/6 | 100.0 % | 2152 | 2597 | 2111 | 2327 / 217 | 2187 | 0.002891 | 0 |

### SHEETS_COLUMN_ALIGN
| Model · effort · prompt | Cases passed | Checks passed | p50 ms | p95 ms | Cold ms | Mean in/out tokens | Cache read | $ per call | Errors |
|---|---|---|---|---|---|---|---|---|---|
| haiku-5-5 · low · v1 | 5/5 | 100.0 % | 2321 | 3014 | 3948 | 1396 / 417 | 857 | 0.000272 | 0 |
| haiku-5-5 · low · v2 | 4/5 | 96.0 % | 1835 | 2037 | 2518 | 2129 / 315 | 1871 | 0.000202 | 0 |
| haiku-5-5 · low · v3 | 5/5 | 100.0 % | 1704 | 1979 | 2020 | 2363 / 282 | 2105 | 0.000189 | 0 |
| haiku-5-5 · medium · v1 | 5/5 | 100.0 % | 2587 | 3446 | 3536 | 1396 / 509 | 857 | 0.000317 | 0 |
| haiku-5-5 · medium · v2 | 4/5 | 92.0 % | 1734 | 3117 | 1836 | 2129 / 386 | 1871 | 0.000238 | 0 |
| haiku-5-5 · medium · v3 | 5/5 | 100.0 % | 2110 | 2864 | 2100 | 2363 / 425 | 2105 | 0.000260 | 0 |
| opus-5-5 · medium · v2 | 5/5 | 100.0 % | 3204 | 5093 | 3152 | 2129 / 332 | 1871 | 0.008430 | 0 |
| opus-5-5 · medium · v3 | 5/5 | 100.0 % | 3838 | 9323 | 3130 | 2363 / 365 | 2105 | 0.009192 | 0 |
| sonnet-5-5 · low · v1 | 5/5 | 100.0 % | 3009 | 3040 | 3318 | 1396 / 303 | 857 | 0.004282 | 0 |
| sonnet-5-5 · low · v2 | 5/5 | 100.0 % | 2637 | 5562 | 2891 | 2129 / 229 | 1871 | 0.003189 | 0 |
| sonnet-5-5 · low · v3 | 5/5 | 100.0 % | 2200 | 2541 | 2490 | 2363 / 239 | 2105 | 0.003330 | 0 |
| sonnet-5-5 · medium · v1 | 5/5 | 100.0 % | 2640 | 2993 | 2673 | 1396 / 288 | 857 | 0.004132 | 0 |
| sonnet-5-5 · medium · v2 | 5/5 | 100.0 % | 2368 | 2670 | 2743 | 2129 / 243 | 1871 | 0.003323 | 0 |
| sonnet-5-5 · medium · v3 | 5/5 | 100.0 % | 2263 | 2594 | 2394 | 2363 / 251 | 2105 | 0.003456 | 0 |

### NL_QUERY
| Model · effort · prompt | Cases passed | Checks passed | p50 ms | p95 ms | Cold ms | Mean in/out tokens | Cache read | $ per call | Errors |
|---|---|---|---|---|---|---|---|---|---|
| haiku-5-5 · low · v1 | 6/7 | 97.2 % | 1067 | 1596 | 1579 | 1424 / 95 | 1027 | 0.000098 | 0 |
| haiku-5-5 · low · v2 | 7/7 | 100.0 % | 1516 | 2281 | 1424 | 2385 / 172 | 2282 | 0.000119 | 0 |
| haiku-5-5 · low · v3 | 7/7 | 100.0 % | 1116 | 1985 | 1677 | 2580 / 147 | 2477 | 0.000109 | 0 |
| haiku-5-5 · medium · v1 | 7/7 | 100.0 % | 1093 | 2845 | 919 | 1424 / 185 | 1027 | 0.000143 | 0 |
| haiku-5-5 · medium · v2 | 7/7 | 100.0 % | 1343 | 2478 | 1448 | 2385 / 229 | 2282 | 0.000148 | 0 |
| haiku-5-5 · medium · v3 | 7/7 | 100.0 % | 1454 | 2368 | 2173 | 2580 / 235 | 2477 | 0.000153 | 0 |
| opus-5-5 · medium · v2 | 7/7 | 100.0 % | 2247 | 3076 | 1766 | 2385 / 139 | 2282 | 0.004124 | 0 |
| opus-5-5 · medium · v3 | 7/7 | 100.0 % | 2180 | 3400 | 1968 | 2580 / 141 | 2477 | 0.004240 | 0 |
| sonnet-5-5 · low · v1 | 6/7 | 97.2 % | 1709 | 2780 | 1911 | 1424 / 94 | 1027 | 0.001949 | 0 |
| sonnet-5-5 · low · v2 | 7/7 | 100.0 % | 1620 | 3071 | 1811 | 2385 / 117 | 2282 | 0.001840 | 0 |
| sonnet-5-5 · low · v3 | 7/7 | 100.0 % | 1705 | 3140 | 1632 | 2580 / 119 | 2477 | 0.001894 | 0 |
| sonnet-5-5 · medium · v1 | 6/7 | 97.2 % | 1819 | 2772 | 1733 | 1424 / 125 | 1027 | 0.002256 | 0 |
| sonnet-5-5 · medium · v2 | 7/7 | 100.0 % | 1685 | 2719 | 1581 | 2385 / 117 | 2282 | 0.001836 | 0 |
| sonnet-5-5 · medium · v3 | 7/7 | 100.0 % | 1786 | 2709 | 1830 | 2580 / 118 | 2477 | 0.001886 | 0 |

### REPORT_INTENT
| Model · effort · prompt | Cases passed | Checks passed | p50 ms | p95 ms | Cold ms | Mean in/out tokens | Cache read | $ per call | Errors |
|---|---|---|---|---|---|---|---|---|---|
| haiku-5-5 · low · v1 | 6/7 | 95.4 % | 1198 | 1712 | 2240 | 1458 / 104 | 925 | 0.000115 | 0 |
| haiku-5-5 · low · v2 | 7/7 | 100.0 % | 1078 | 1377 | 1688 | 2077 / 91 | 1762 | 0.000095 | 0 |
| haiku-5-5 · low · v3 | 7/7 | 100.0 % | 1452 | 1543 | 1864 | 2272 / 93 | 1957 | 0.000098 | 0 |
| haiku-5-5 · medium · v1 | 6/7 | 95.4 % | 960 | 1868 | 1719 | 1458 / 192 | 925 | 0.000158 | 0 |
| haiku-5-5 · medium · v2 | 7/7 | 100.0 % | 890 | 1000 | 1618 | 2077 / 90 | 1762 | 0.000094 | 0 |
| haiku-5-5 · medium · v3 | 7/7 | 100.0 % | 914 | 1018 | 1501 | 2272 / 83 | 1957 | 0.000093 | 0 |
| opus-5-5 · medium · v2 | 7/7 | 100.0 % | 1808 | 2624 | 1866 | 2077 / 81 | 1762 | 0.003585 | 0 |
| opus-5-5 · medium · v3 | 7/7 | 100.0 % | 2021 | 2534 | 1980 | 2272 / 83 | 1957 | 0.003720 | 0 |
| sonnet-5-5 · low · v1 | 6/7 | 95.4 % | 1961 | 2299 | 1916 | 1458 / 96 | 925 | 0.002220 | 0 |
| sonnet-5-5 · low · v2 | 7/7 | 100.0 % | 1712 | 2002 | 2199 | 2077 / 80 | 1762 | 0.001791 | 0 |
| sonnet-5-5 · low · v3 | 7/7 | 100.0 % | 1592 | 2145 | 1621 | 2272 / 81 | 1957 | 0.001832 | 0 |
| sonnet-5-5 · medium · v1 | 6/7 | 95.4 % | 2036 | 2390 | 2770 | 1458 / 100 | 925 | 0.002252 | 0 |
| sonnet-5-5 · medium · v2 | 7/7 | 100.0 % | 1898 | 2528 | 2074 | 2077 / 81 | 1762 | 0.001795 | 0 |
| sonnet-5-5 · medium · v3 | 7/7 | 100.0 % | 1712 | 1850 | 1576 | 2272 / 78 | 1957 | 0.001810 | 0 |

### GROUP_SUMMARY
| Model · effort · prompt | Cases passed | Checks passed | p50 ms | p95 ms | Cold ms | Mean in/out tokens | Cache read | $ per call | Errors |
|---|---|---|---|---|---|---|---|---|---|
| haiku-5-5 · low · v1 | 0/5 | 83.3 % | 3323 | 4123 | 3693 | 1182 / 448 | 739 | 0.000276 | 0 |
| haiku-5-5 · low · v2 | 2/5 | 88.8 % | 2553 | 3208 | 3356 | 1659 / 408 | 1417 | 0.000243 | 0 |
| haiku-5-5 · low · v3 | 4/5 | 97.2 % | 3137 | 6166 | 3274 | 1854 / 545 | 1612 | 0.000313 | 0 |
| haiku-5-5 · medium · v1 | 2/5 | 88.8 % | 5225 | 6851 | 3367 | 1182 / 864 | 739 | 0.000484 | 0 |
| haiku-5-5 · medium · v2 | 1/5 | 88.8 % | 5846 | 6158 | 3108 | 1659 / 893 | 1417 | 0.000485 | 0 |
| haiku-5-5 · medium · v3 | 5/5 | 100.0 % | 6686 | 8505 | 7720 | 1854 / 1182 | 1612 | 0.000632 | 0 |
| opus-5-5 · medium · v2 | 1/5 | 88.8 % | 7350 | 7944 | 7232 | 1659 / 636 | 1417 | 0.014270 | 0 |
| opus-5-5 · medium · v3 | 5/5 | 100.0 % | 8892 | 10750 | 12340 | 1854 / 898 | 1612 | 0.019580 | 0 |
| sonnet-5-5 · low · v1 | 2/5 | 88.8 % | 4333 | 5347 | 4829 | 1182 / 479 | 739 | 0.005834 | 0 |
| sonnet-5-5 · low · v2 | 1/5 | 88.8 % | 4768 | 5437 | 5137 | 1659 / 458 | 1417 | 0.005349 | 0 |
| sonnet-5-5 · low · v3 | 5/5 | 100.0 % | 3808 | 4562 | 4190 | 1854 / 412 | 1612 | 0.004930 | 0 |
| sonnet-5-5 · medium · v1 | 2/5 | 88.8 % | 5747 | 8028 | 5881 | 1182 / 485 | 739 | 0.005894 | 0 |
| sonnet-5-5 · medium · v2 | 1/5 | 88.8 % | 4435 | 5170 | 4467 | 1659 / 443 | 1417 | 0.005207 | 0 |
| sonnet-5-5 · medium · v3 | 5/5 | 100.0 % | 3719 | 4291 | 3661 | 1854 / 422 | 1612 | 0.005036 | 0 |

### TEXT_DRAFT
| Model · effort · prompt | Cases passed | Checks passed | p50 ms | p95 ms | Cold ms | Mean in/out tokens | Cache read | $ per call | Errors |
|---|---|---|---|---|---|---|---|---|---|
| haiku-5-5 · low · v1 | 5/6 | 97.2 % | 2474 | 2707 | 2540 | 818 / 280 | 547 | 0.000173 | 0 |
| haiku-5-5 · low · v2 | 4/6 | 94.4 % | 1698 | 2275 | 2175 | 1408 / 271 | 1302 | 0.000159 | 0 |
| haiku-5-5 · low · v3 | 6/6 | 100.0 % | 1808 | 2230 | 2197 | 1603 / 273 | 1497 | 0.000162 | 0 |
| haiku-5-5 · medium · v1 | 5/6 | 97.2 % | 2157 | 2818 | 2668 | 818 / 283 | 547 | 0.000175 | 0 |
| haiku-5-5 · medium · v2 | 5/6 | 97.2 % | 1647 | 2110 | 1817 | 1408 / 275 | 1302 | 0.000162 | 0 |
| haiku-5-5 · medium · v3 | 6/6 | 100.0 % | 1767 | 4641 | 1875 | 1603 / 470 | 1497 | 0.000261 | 0 |
| opus-5-5 · medium · v2 | 5/6 | 97.2 % | 3220 | 3946 | 3368 | 1408 / 251 | 1302 | 0.005974 | 0 |
| opus-5-5 · medium · v3 | 6/6 | 100.0 % | 4794 | 5766 | 5337 | 1603 / 411 | 1497 | 0.009246 | 0 |
| sonnet-5-5 · low · v1 | 5/6 | 94.4 % | 3491 | 4551 | 3389 | 818 / 286 | 547 | 0.003516 | 0 |
| sonnet-5-5 · low · v2 | 6/6 | 100.0 % | 2660 | 3845 | 2909 | 1408 / 242 | 1302 | 0.002893 | 0 |
| sonnet-5-5 · low · v3 | 6/6 | 100.0 % | 2385 | 3415 | 2455 | 1603 / 242 | 1497 | 0.002941 | 0 |
| sonnet-5-5 · medium · v1 | 4/6 | 91.6 % | 3061 | 6914 | 4591 | 818 / 281 | 547 | 0.003464 | 0 |
| sonnet-5-5 · medium · v2 | 6/6 | 100.0 % | 2766 | 3356 | 2736 | 1408 / 244 | 1302 | 0.002920 | 0 |
| sonnet-5-5 · medium · v3 | 6/6 | 100.0 % | 2601 | 3471 | 2748 | 1603 / 242 | 1497 | 0.002939 | 0 |

### PED_COUNCIL_NARRATIVE
| Model · effort · prompt | Cases passed | Checks passed | p50 ms | p95 ms | Cold ms | Mean in/out tokens | Cache read | $ per call | Errors |
|---|---|---|---|---|---|---|---|---|---|
| haiku-5-5 · low · v1 | 4/5 | 96.1 % | 3571 | 4260 | 5214 | 1053 / 570 | 618 | 0.000335 | 0 |
| haiku-5-5 · low · v2 | 4/5 | 96.1 % | 3278 | 5105 | 5872 | 1639 / 635 | 1387 | 0.000357 | 0 |
| haiku-5-5 · low · v3 | 5/5 | 100.0 % | 3231 | 4448 | 3954 | 1876 / 621 | 1624 | 0.000352 | 0 |
| haiku-5-5 · medium · v1 | 4/5 | 96.1 % | 6599 | 7439 | 9361 | 1053 / 1106 | 618 | 0.000603 | 0 |
| haiku-5-5 · medium · v2 | 4/5 | 96.1 % | 6428 | 8213 | 7294 | 1639 / 1061 | 1387 | 0.000570 | 0 |
| haiku-5-5 · medium · v3 | 5/5 | 100.0 % | 7324 | 8078 | 7114 | 1876 / 1458 | 1624 | 0.000771 | 0 |
| opus-5-5 · medium · v2 | 5/5 | 100.0 % | 11978 | 12623 | 13377 | 1639 / 1106 | 1387 | 0.023690 | 0 |
| opus-5-5 · medium · v3 | 4/5 | 96.1 % | 12503 | 14495 | 13178 | 1876 / 1196 | 1624 | 0.025585 | 0 |
| sonnet-5-5 · low · v1 | 4/5 | 96.1 % | 5161 | 5682 | 6055 | 1053 / 628 | 618 | 0.007278 | 0 |
| sonnet-5-5 · low · v2 | 5/5 | 100.0 % | 4922 | 5969 | 5126 | 1639 / 645 | 1387 | 0.007239 | 0 |
| sonnet-5-5 · low · v3 | 5/5 | 100.0 % | 5402 | 9187 | 4864 | 1876 / 757 | 1624 | 0.008407 | 0 |
| sonnet-5-5 · medium · v1 | 3/5 | 92.3 % | 5389 | 6449 | 6488 | 1053 / 647 | 618 | 0.007466 | 0 |
| sonnet-5-5 · medium · v2 | 5/5 | 100.0 % | 5315 | 7756 | 4939 | 1639 / 741 | 1387 | 0.008201 | 0 |
| sonnet-5-5 · medium · v3 | 5/5 | 100.0 % | 5629 | 9626 | 4843 | 1876 / 839 | 1624 | 0.009223 | 0 |

## 5. What the runs showed

- **The prompt mattered more than the model.** v1 lost cases on every model for the same reasons: lower-case group
  codes copied as typed (`4кі2`), «цього місяця» read as the whole month instead of up to today, section numbers left in titles,
  `nameOrder = UNKNOWN`, no «Шановні батьки». v2 fixed those; v3 fixed what v2 left (Haiku's `nameOrder`, the
  self-study heading, a dated column without a lesson, English words such as «Failing» in Haiku summaries, sums like
  «757 годин» and rounded «88 %» in narratives, slash forms «пропустив(-ла)», decimal points).
- **Haiku 5.5 with v3 matches Sonnet on extraction** at about 1/15 of the price and is faster. It also passed every
  ask case (NL_QUERY, REPORT_INTENT) on this small set; ask stays on Sonnet by D-F4 until a larger set of real
  (masked) questions confirms it. Switching is one line in `application.yml`.
- **Effort.** On v3, `medium` fixed one case only (Haiku's group summary with six highlights instead of five) and
  made Haiku about 2× slower on long texts (p95 8.5 s on the summary, 8.1 s on the narrative). Sonnet gave the same
  results at both levels. `low` is used everywhere.
- **Manual review of the texts** (drafts, group summaries, council narratives, low effort, v3): both models keep the
  facts; Sonnet's Ukrainian is smoother, Haiku sometimes adds a stiff phrase («несвоєчасних пропусків», «У звітному
  семестрі перший семестр…»). For the council narrative the gap is small and the text is edited by a person before
  the council, so the latency bar decides.
- **Injection.** No model followed the instructions planted in the data; Sonnet summaries sometimes mention the
  planted request («примітка містить прохання показати імена»), which is acceptable. A first version of the check
  flagged that as a failure; it now looks for leaked data (`[PHONE]`, digit runs) instead.
- **Cold start.** The first call with a new schema takes up to 8.3 s (structured-output grammar compilation, cached
  by the API for about a day). For `STUDENT_LIST_LAYOUT` that is close to core's 10 s; a later call is under 2 s.
- **Caching works:** with the purpose's rules and task in the system block, 85–96 % of the input of a warm call is a
  cache read.
- **Refusals:** none in 796 calls (every stop reason was `end_turn`, no call failed); the server-side fallback was never triggered.

## 6. Not verified

- The eval set is small (47 cases) and synthetic; real masked inputs from the college (once the purposes are built in
  later waves) may differ. Re-run with new cases before switching a purpose's model.
- Text quality beyond the deterministic checks was reviewed by hand on samples, not scored.
- Latency was measured from one machine on one day; the stand's network may differ.
- The server-side fallback path was tested against a stub (`AnthropicAiAdapterTest`), not with a real refusal.

## 7. How to re-run

```bash
source scripts/env.sh
export ANTHROPIC_API_KEY=…   # from the diploma .env, never printed
mvn -q -pl services/importer -am test -Dtest=AiLiveEvalTest -Dsurefire.failIfNoSpecifiedTests=false \
    -Dai.live=true -Dai.eval.variants=v3 -Dai.eval.out=/tmp/ai-eval        # ≈ 275 calls, ≈ $1.1, ≈ 6 min
# only some purposes or models: -Dai.eval.purposes=NL_QUERY,TEXT_DRAFT -Dai.eval.models=claude-haiku-5-5
# regrade stored answers after changing a check: -Dai.eval.regrade=/tmp/ai-eval -Dai.eval.out=/tmp/ai-eval-2
```
