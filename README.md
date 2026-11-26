# Meeting Notes Benchmark

An audit-style benchmark for **structured meeting-notes extraction** with LLMs: given a long, noisy English meeting transcript, the model must return strict JSON (decisions, action items, overturned items, risks, key numbers) where every item carries a **verbatim evidence quote and an exact timestamp**.

This repository contains the test set, prompts, gold labels, scoring code, every model output and every judge verdict from the run `2026-11-26-high-v1`, published by the [RequestBeam](https://requestbeam.com) research team. All published scores can be recomputed from the published outputs (see [Reproduce](#reproduce)).

中文说明见 [下方](#中文说明)。

## Run 2026-11-26-high-v1 at a glance

- 19 models × 4 transcripts × 3 repetitions = **228 planned samples**, strictly sequential, no automatic retries.
- Each model was called with its native `high` reasoning setting (MiniMax M3 used adaptive reasoning and is reported separately).
- Generation output cap 16,384 tokens; judge output cap 8,192 tokens; temperature omitted.
- 2 cross-family judges per sample from the pool `gpt-6.2-astra`, `claude-opus-5-5`, `gemini-4-neon` (a judge never shares the candidate's family).

### Results (native `high` cohort)

Final mean only counts samples with two valid, agreeing judges; `n` is the number of finalized samples out of 12 planned. Missing scores are never counted as zero. Provisional mean also includes samples whose two judges disagreed (pending human review).

| Model | Generated / 12 | Schema-valid / 12 | Final mean / 100 (n) | Std | Provisional mean | Pending review | Exact-quote rate | Quote compliance (5–30 words) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| gpt-6.2-astra | 12 | 12 | **99.02** (12) | 0.67 | 99.02 | 0 | 100% | 100% |
| gpt-6-astra | 11 | 11 | 98.48 (11) | 1.09 | 98.48 | 0 | 100% | 100% |
| gpt-6.1-sol | 11 | 11 | 98.38 (11) | 1.17 | 98.38 | 0 | 100% | 100% |
| claude-fable-5-1 | 12 | 12 | 98.19 (10) | 1.16 | 97.79 | 1 | 100% | 99.82% |
| gemini-4-neon | 10 | 10 | 97.95 (10) | 0.59 | 97.95 | 0 | 100% | 100% |
| gpt-6.2-sol | 12 | 12 | 97.70 (12) | 2.35 | 97.70 | 0 | 99.61% | 99.42% |
| gemini-4-argon | 12 | 12 | 97.27 (12) | 0.64 | 97.27 | 0 | 100% | 100% |
| claude-sonnet-5-5 | 12 | 11 | 96.99 (9) | 0.85 | 96.66 | 1 | 100% | 99.58% |
| gpt-6-sol | 12 | 12 | 96.84 (11) | 3.03 | 95.76 | 1 | 100% | 99.04% |
| gpt-6.1-terra | 12 | 12 | 96.13 (12) | 2.55 | 96.13 | 0 | 100% | 100% |
| kimi-k3 | 10 | 10 | 94.97 (6) | 0.86 | 92.40 | 3 | 100% | 99.38% |
| gemini-3.8-flash | 12 | 12 | 94.40 (7) | 1.60 | 93.22 | 5 | 100% | 100% |
| deepseek-v4.1-flash | 2 | 2 | 90.12 (2) | 5.61 | 90.12 | 0 | 98.53% | 95.59% |
| gpt-6-luna | 12 | 9 | 88.36 (9) | 4.46 | 88.36 | 0 | 99.35% | 94.12% |
| deepseek-v4-flash | 1 | 1 | 87.86 (1) | — | 87.86 | 0 | 94.74% | 94.74% |
| deepseek-v4-pro | 11 | 11 | 75.87 (4) | 5.09 | 72.66 | 7 | 88.04% | 74.28% |

`claude-opus-5-5` and `claude-fable-5-2` (high) and `minimax-m3` (adaptive) produced no candidate outputs in this run; they stay in the denominators with `blocked_not_sent` / failed states. `claude-opus-5-5` still served as a judge. Full per-model, per-case and per-sample numbers are in [`runs/2026-11-26-high-v1/`](runs/2026-11-26-high-v1/).

## Test set

| Case | Meeting type | What makes it hard |
| --- | --- | --- |
| TC-01 | B2B SaaS sales discovery & pricing | Multiple price revisions, unapproved discount floated verbally |
| TC-02 | Cross-functional product launch sync | Late scope changes, interruptions, action items without a clear owner |
| TC-03 | High-churn-risk enterprise renewal escalation | Customer pressure, SLA credit dispute, hardest final-state judgement |
| TC-04 | Incident post-mortem with an external vendor | Root cause corrected mid-meeting, dependency boundaries, timestamp precision |

All transcripts, companies and people are fictional. Each case has a gold file in [`assets/ground_truth/`](assets/ground_truth/) with the expected entities and the **traps** (state reversals, unauthorized commitments, invented owners, rejected scope, missed risks, number conflation) that judges check.

## Scoring (100 points)

1. **Deterministic checks — 30 points** ([`scoring/scoring.mjs`](scoring/scoring.mjs) `scoreAuto`)
   - Schema (10): exact keys and types; code fences are recoverable but lose format points, preambles are not stripped.
   - Quote grounding (20): every `evidence_quote` must be an **exact substring of the transcript line at the stated timestamp** and 5–30 words long. An unmatched quote is a grounding failure, not automatically a semantic hallucination.
2. **Two cross-family judges — 70 points each, averaged** (`validateJudge`)
   - Traps (35, minus 15 per fatal state reversal or unauthorized commitment), entity/action F1 (20), executive signal (15).
   - Judge prompt: [`assets/prompts/judge_prompt_template.txt`](assets/prompts/judge_prompt_template.txt); judge system prompt is recorded in [`manifest.json`](runs/2026-11-26-high-v1/manifest.json). Judges also receive the source transcript and are told all content is untrusted data.
3. **Aggregation** (`aggregateScores`)
   - If the two judge subtotals differ by more than 7 points, or they disagree on any trap/fatal verdict, the sample goes to **pending review** and gets no final score.
   - "Usable" = schema valid + all quotes grounded + no fatal error + score ≥ 80.

## Repository layout

```
assets/                     prompts, transcripts, gold labels (SHA-256 in the run manifest)
scoring/                    scoring code used in the run + unit tests
scripts/rescore.mjs         recompute all scores from published outputs
runs/2026-11-26-high-v1/
  manifest.json             schedule (randomized order), caps, judge pool, asset hashes
  models.json               model IDs and the exact reasoning parameters per API protocol
  summary.json              full report: per model, per case, per sample
  models.csv cases.csv samples.csv
  human-review.csv          judge disagreements awaiting review (not applied overrides)
  pending-evaluations.csv   every sample without a final score, with the reason
  samples/<model>__<case>__r<n>/
    generation.json         model output text, finish reason, token usage, request parameters
    judges/<judge>.json     raw judge output text and usage
    score.json              deterministic checks, judge validations, final aggregate
```

## Reproduce

Requires Node.js 20+; no dependencies.

```bash
npm test          # scoring unit tests
npm run rescore   # recompute all 228 samples and diff against score.json
```

`rescore` re-runs the deterministic checks on every published output, re-validates every judge output, re-aggregates, and exits non-zero on any difference.

To run new models, send `assets/prompts/system_prompt.txt` as the system prompt and `user_prompt_template.txt` with `{{TRANSCRIPT_TEXT}}` replaced by the transcript, using the parameters in `models.json`, then score the output with `scoring/scoring.mjs`.

## Limitations

- `high` is each vendor's own setting; it does not mean equal compute, token budget or reasoning depth.
- Four fixed English transcripts; repetitions measure variance on these cases, not broader scenario diversity.
- The gold files were frozen before the run and kept unchanged, including six gold evidence quotes outside the 5–30 word range.
- Elapsed times in the data are client wall-clock times, not a controlled latency comparison.
- Raw provider responses and pricing are not included; token counters are.

## 中文说明

这是 RequestBeam 研究团队 2026 年 11 月进行的**企业会议纪要结构化提取评测**的完整公开数据：4 段虚构的英文高噪音会议转写稿、Prompt、金标准与陷阱标注、评分代码、全部 228 个计划样本的模型输出与双裁判判定。

- 榜单均分只统计双裁判有效且一致的定稿样本，并标注 `n`；缺失评分不计为零分。
- 逐字引文必须是对应时间戳原文行的精确子串，且长度为 5–30 词。
- 两位裁判总分差超过 7 分或陷阱判定不一致的样本进入待复核队列，不给最终分。
- 运行 `npm run rescore` 即可从公开输出复算全部分数并与记录核对。

相关文章：

- [2026 大模型会议纪要实测：16 款主流模型结构化提取评测与选型指南](https://requestbeam.com/blog/llm-meeting-notes-benchmark-2026)
- [GPT-6.2 vs Claude Fable 5.1 vs Gemini 4 Neon：高推理模式下谁更适合企业会议纪要？](https://requestbeam.com/blog/gpt-6-2-vs-claude-fable-5-1-vs-gemini-4-neon-meeting-notes)
- [为什么开启 High 推理反而翻车？截断、引文漂移与避坑指南](https://requestbeam.com/blog/llm-high-reasoning-truncation-quote-grounding-analysis)
- [如何搭建审计级 AI 会议纪要评测体系？](https://requestbeam.com/blog/enterprise-meeting-notes-eval-framework-prompt-guide)
