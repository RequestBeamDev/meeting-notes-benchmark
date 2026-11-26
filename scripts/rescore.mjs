// Recompute every published score from the published model outputs and compare
// with the recorded score.json files. Exits non-zero on any mismatch.
//
//   node scripts/rescore.mjs [run-id]
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { parseCandidate, scoreAuto, validateJudge, aggregateScores } from '../scoring/scoring.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const runId = process.argv[2] ?? '2026-11-26-high-v1';
const samplesDir = path.join(root, 'runs', runId, 'samples');
const readJson = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const exists = file => fs.access(file).then(() => true, () => false);
const normalize = value => JSON.parse(JSON.stringify(value));

let checked = 0;
const mismatches = [];
for (const sampleId of (await fs.readdir(samplesDir)).sort()) {
    const dir = path.join(samplesDir, sampleId);
    const score = await readJson(path.join(dir, 'score.json'));
    const generation = await readJson(path.join(dir, 'generation.json'));
    const gold = await readJson(path.join(root, 'assets/ground_truth', `${score.case_id}.json`));
    const transcript = await fs.readFile(path.join(root, 'assets', gold.transcript_file), 'utf8');

    const auto = { ...scoreAuto(parseCandidate(generation.output_text ?? ''), transcript, gold), candidate_family: generation.family };
    const judges = [];
    for (const recorded of score.judges) {
        const file = path.join(dir, 'judges', `${recorded.model_id}.json`);
        if (!(await exists(file))) { judges.push(recorded); continue; }
        const response = await readJson(file);
        const validation = response.state === 'generated' ? validateJudge(response.output_text, gold) : { valid: false, errors: [response.state] };
        judges.push({ family: recorded.family, model_id: recorded.model_id, validation });
    }
    const aggregate = aggregateScores(auto, ...judges);

    const checks = { auto: [auto, score.auto], judges: [judges, score.judges], aggregate: [aggregate, score.aggregate] };
    for (const [part, [computed, recorded]] of Object.entries(checks)) {
        if (!isDeepStrictEqual(normalize(computed), recorded)) mismatches.push(`${sampleId}: ${part}`);
    }
    checked++;
}

console.log(`rescored ${checked} samples, ${mismatches.length} mismatches`);
for (const line of mismatches) console.log(`  ${line}`);
process.exit(mismatches.length ? 1 : 0);
