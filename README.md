# Meeting Notes Benchmark — Data

Experiment inputs and results of the **RequestBeam meeting-notes extraction benchmark**, run `2026-11-26-high-v1`. The benchmark was designed and run by the [RequestBeam](https://requestbeam.com) research team.

Analysis and model recommendations: **[RequestBeam Meeting Notes Benchmark 2026](https://requestbeam.com/cn/blog/llm-meeting-notes-benchmark-2026)**

This repository contains only the experiment inputs and result data. For findings and model selection guidance, see the article linked above.

## Contents

```
assets/
  transcripts/              4 English meeting transcripts (fictional people and companies)
  ground_truth/             gold labels and traps per case
  prompts/                  system prompt, user prompt template (incl. output schema), judge prompt template
scoring/                    scoring code used in the run, with unit tests
runs/2026-11-26-high-v1/
  manifest.json             schedule, output caps, judge pool, judge system prompt, asset SHA-256
  models.json               model IDs and reasoning parameters per API protocol
  summary.json              per-model, per-case and per-sample results
  models.csv cases.csv samples.csv
  human-review.csv          samples where the two judges disagreed
  pending-evaluations.csv   samples without a final score, with the reason
  samples/<model>__<case>__r<n>/
    generation.json         model output, finish reason, token usage, request parameters
    judges/<judge>.json     judge output and token usage
    score.json              deterministic checks, judge validations, aggregate score
```

## Run parameters

- 19 models × 4 cases × 3 repetitions = 228 planned samples, sequential, no automatic retries.
- Native `high` reasoning per vendor; MiniMax M3 ran with adaptive reasoning as a separate cohort.
- Output cap 16,384 tokens (generation) and 8,192 tokens (judges); temperature omitted.
- Two judges per sample from `gpt-6.2-astra`, `claude-opus-5-5`, `gemini-4-neon`, never from the candidate's family.
- Score = deterministic checks (30) + mean of two judges (70). Samples whose judges differ by more than 7 points or disagree on any trap have no final score.

Not included: raw provider responses, routing and pricing data.

## License

- Code in `scoring/`: [MIT](LICENSE)
- Data, prompts and transcripts (everything else): [CC BY 4.0](LICENSE-DATA) — please credit "RequestBeam Meeting Notes Benchmark" and link to this repository.
