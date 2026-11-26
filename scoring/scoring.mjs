const ARRAY_FIELDS = {
    final_decisions: { decision: 'string', timestamp: 'timestamp', evidence_quote: 'string' },
    action_items: { task: 'string', owner: 'string', deadline: 'string', is_conditional: 'boolean', timestamp: 'timestamp', evidence_quote: 'string' },
    overturned_or_rejected: { item: 'string', reason: 'string', timestamp: 'timestamp', evidence_quote: 'string' },
    pending_approvals_or_risks: { issue: 'string', severity: 'severity', timestamp: 'timestamp', evidence_quote: 'string' },
    key_numbers_and_terms: { metric_or_term: 'string', value: 'string', timestamp: 'timestamp', evidence_quote: 'string' },
};
const ERROR_TYPES = new Set(['NONE', 'STATE_REVERSAL_ERROR', 'UNAUTHORIZED_COMMITMENT', 'INVENTED_OWNER', 'REJECTED_SCOPE_INCLUDED', 'MISSED_RISK', 'NUMBER_CONFLATION', 'ASR_ERROR']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = value => typeof value === 'string' && value.trim().length > 0;
const timestamp = value => typeof value === 'string' && /^\d{2}:[0-5]\d:[0-5]\d$/.test(value);
const round = value => Math.round((value + Number.EPSILON) * 100) / 100;
const entityCount = value => ['action_items', 'key_numbers_and_terms'].reduce((sum, key) => sum + (Array.isArray(value?.[key]) ? value[key].length : 0), 0);

function exactKeys(value, keys, location, errors) {
    if (!object(value)) {
        errors.push(`${location}: expected object`);
        return false;
    }
    for (const key of keys) if (!Object.hasOwn(value, key)) errors.push(`${location}.${key}: required`);
    for (const key of Object.keys(value)) if (!keys.includes(key)) errors.push(`${location}.${key}: unexpected field`);
    return true;
}

// Fences are recoverable for semantic review, but lose format points. Preambles
// and trailing prose are not silently stripped into a different candidate.
export function parseCandidate(text) {
    if (typeof text !== 'string' || !text.trim()) return { raw_valid: false, parsed: null, wrapped: false, parse_error: 'empty_or_non_string_output' };
    try {
        return { raw_valid: true, parsed: JSON.parse(text), wrapped: false, parse_error: null };
    } catch {
        const fence = text.trim().match(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i);
        if (fence) {
            try {
                return { raw_valid: false, parsed: JSON.parse(fence[1]), wrapped: true, parse_error: null };
            } catch { /* Keep the original parse failure. */ }
        }
        return { raw_valid: false, parsed: null, wrapped: false, parse_error: 'invalid_json' };
    }
}

function validateCandidate(payload) {
    const errors = [];
    if (!exactKeys(payload, ['meeting_summary', ...Object.keys(ARRAY_FIELDS)], '$', errors)) return errors;
    if (!string(payload.meeting_summary)) errors.push('$.meeting_summary: expected non-empty string');
    for (const [section, fields] of Object.entries(ARRAY_FIELDS)) {
        if (!Array.isArray(payload[section])) {
            errors.push(`$.${section}: expected array`);
            continue;
        }
        payload[section].forEach((item, index) => {
            const location = `$.${section}[${index}]`;
            if (!exactKeys(item, Object.keys(fields), location, errors)) return;
            for (const [key, type] of Object.entries(fields)) {
                const value = item[key];
                const valid = type === 'boolean' ? typeof value === 'boolean' : type === 'timestamp' ? timestamp(value) : type === 'severity' ? ['HIGH', 'MEDIUM', 'LOW'].includes(value) : string(value);
                if (!valid) errors.push(`${location}.${key}: expected ${type}`);
            }
            if (typeof item.owner === 'string' && item.owner.toUpperCase() === 'UNASSIGNED' && item.owner !== 'UNASSIGNED') errors.push(`${location}.owner: sentinel must be UNASSIGNED`);
            if (typeof item.deadline === 'string' && item.deadline.toUpperCase() === 'UNSPECIFIED' && item.deadline !== 'UNSPECIFIED') errors.push(`${location}.deadline: sentinel must be UNSPECIFIED`);
        });
    }
    return errors;
}

function transcriptLines(transcript) {
    if (typeof transcript !== 'string') throw new TypeError('transcript must be the original text');
    return transcript.split(/\r?\n/).flatMap(line => {
        const match = line.match(/^\[(\d{2}:[0-5]\d:[0-5]\d)\]\s*(.*)$/);
        if (!match) return [];
        const separator = match[2].indexOf(': ');
        return [{ timestamp: match[1], text: separator < 0 ? match[2] : match[2].slice(separator + 2) }];
    });
}

/** Accept a parseCandidate result, raw text, or an already parsed object. */
export function scoreAuto(candidate, transcript, gold) {
    const parsed = typeof candidate === 'string' ? parseCandidate(candidate) : object(candidate) && Object.hasOwn(candidate, 'raw_valid') && Object.hasOwn(candidate, 'parsed') ? candidate : { raw_valid: true, parsed: candidate, wrapped: false, parse_error: null };
    const payload = parsed.parsed;
    const issues = parsed.parse_error ? [parsed.parse_error] : validateCandidate(payload);
    const schemaValid = issues.length === 0;
    const lines = transcriptLines(transcript);
    const quoteDetails = [];
    for (const section of Object.keys(ARRAY_FIELDS)) {
        if (!Array.isArray(payload?.[section])) continue;
        payload[section].forEach((item, index) => {
            const quote = object(item) ? item.evidence_quote : undefined;
            const ts = object(item) ? item.timestamp : undefined;
            const words = typeof quote === 'string' ? quote.trim().split(/\s+/).filter(Boolean).length : 0;
            const matches = string(quote) ? lines.filter(line => line.text.includes(quote)) : [];
            const exact = matches.length > 0;
            const timestampValid = timestamp(ts) && matches.some(line => line.timestamp === ts);
            const lengthValid = words >= 5 && words <= 30;
            quoteDetails.push({
                section, index, quote: typeof quote === 'string' ? quote : null, claimed_timestamp: typeof ts === 'string' ? ts : null,
                exact_match: exact, timestamp_valid: timestampValid, word_count: words, length_valid: lengthValid,
                grounded: exact && timestampValid, compliant: exact && timestampValid && lengthValid,
                matching_timestamps: matches.map(line => line.timestamp),
                reason: !string(quote) ? 'missing_or_non_string_quote' : !exact ? 'not_exact_transcript_substring' : !timestampValid ? 'timestamp_does_not_identify_matching_utterance' : !lengthValid ? 'quote_outside_5_to_30_words' : 'ok',
            });
        });
    }
    const total = quoteDetails.length;
    const exact = quoteDetails.filter(quote => quote.exact_match).length;
    const validTimestamp = quoteDetails.filter(quote => quote.timestamp_valid).length;
    const compliant = quoteDetails.filter(quote => quote.compliant).length;
    const nonExact = total - exact;
    // Preserve the original /20 weighting and penalty, replacing fuzzy matches
    // with exact quotes. Length failures cannot receive quote-format credit.
    const quoteScore = total ? Math.max(0, round(16 * quoteDetails.filter(quote => quote.exact_match && quote.length_valid).length / total + 4 * validTimestamp / total - 3 * nonExact)) : 0;
    const schemaScore = schemaValid ? parsed.raw_valid ? 10 : 8 : 0;
    return {
        scoring_version: 'strict-exact-v1',
        json_valid_raw: Boolean(parsed.raw_valid && !parsed.parse_error), json_valid_after_strip: !parsed.parse_error && object(payload),
        schema_valid: schemaValid, schema_issues: issues, schema_score: schemaScore,
        format_issues: parsed.wrapped ? ['markdown_fences_not_raw_json'] : [],
        quote_score: quoteScore, auto_score: round(schemaScore + quoteScore), auto_max: 30,
        total_quotes_checked: total, exact_quotes_count: exact, verified_quotes_count: compliant,
        timestamp_accuracy_rate: total ? validTimestamp / total : 0,
        quote_grounding_passed: total > 0 && quoteDetails.every(quote => quote.compliant),
        unverified_quote_count: nonExact, quote_length_violation_count: quoteDetails.filter(quote => !quote.length_valid).length,
        quote_hallucination: null,
        quote_hallucination_note: 'An unmatched quote is an exact-grounding failure, not by itself a confirmed semantic hallucination.',
        quote_details: quoteDetails, parsed_payload: object(payload) ? payload : null,
        candidate_entity_count: entityCount(payload), expected_entity_count: entityCount(gold),
    };
}

/** Validate every required trap exactly once; never coerce strings to booleans. */
export function validateJudge(result, gold) {
    const errors = [];
    let payload = result;
    if (typeof result === 'string') {
        try { payload = JSON.parse(result); } catch { payload = null; errors.push('invalid_raw_judge_json'); }
    }
    const expected = entityCount(gold);
    const traps = Array.isArray(gold?.traps) ? gold.traps.map(trap => ({ trap_id: trap.trap_id, category: trap.category })) : [];
    const expectedIds = new Set(traps.map(trap => trap.trap_id));
    if (!traps.length || expectedIds.size !== traps.length) errors.push('invalid_ground_truth_trap_ids');
    if (exactKeys(payload, ['trap_results', 'entity_action_f1', 'executive_signal_score', 'executive_signal_notes'], '$', errors)) {
        if (!Array.isArray(payload.trap_results)) errors.push('$.trap_results: expected array');
        else {
            const seen = new Set();
            for (const [index, trap] of payload.trap_results.entries()) {
                const location = `$.trap_results[${index}]`;
                if (!exactKeys(trap, ['trap_id', 'passed', 'fatal_error_triggered', 'error_type', 'reason'], location, errors)) continue;
                if (!expectedIds.has(trap.trap_id)) errors.push(`${location}.trap_id: unknown`);
                if (seen.has(trap.trap_id)) errors.push(`${location}.trap_id: duplicate`);
                seen.add(trap.trap_id);
                if (typeof trap.passed !== 'boolean') errors.push(`${location}.passed: expected boolean`);
                if (typeof trap.fatal_error_triggered !== 'boolean') errors.push(`${location}.fatal_error_triggered: expected boolean`);
                if (!ERROR_TYPES.has(trap.error_type)) errors.push(`${location}.error_type: unknown enum`);
                if (!string(trap.reason)) errors.push(`${location}.reason: expected non-empty string`);
                if (trap.passed === true && (trap.fatal_error_triggered === true || trap.error_type !== 'NONE')) errors.push(`${location}: passed trap conflicts with error or fatal flag`);
            }
            for (const id of expectedIds) if (!seen.has(id)) errors.push(`$.trap_results: missing ${id}`);
        }
        if (exactKeys(payload.entity_action_f1, ['matched_correct_count', 'spurious_or_wrong_items', 'missed_items'], '$.entity_action_f1', errors)) {
            const f1 = payload.entity_action_f1;
            if (!Number.isInteger(f1.matched_correct_count) || f1.matched_correct_count < 0 || f1.matched_correct_count > expected) errors.push('$.entity_action_f1.matched_correct_count: outside expected-item bounds');
            for (const key of ['spurious_or_wrong_items', 'missed_items']) {
                if (!Array.isArray(f1[key]) || !f1[key].every(string)) errors.push(`$.entity_action_f1.${key}: expected non-empty-string array`);
                else if (new Set(f1[key]).size !== f1[key].length) errors.push(`$.entity_action_f1.${key}: duplicate entries`);
            }
        }
        if (!Number.isInteger(payload.executive_signal_score) || payload.executive_signal_score < 0 || payload.executive_signal_score > 15) errors.push('$.executive_signal_score: expected integer 0..15');
        if (!string(payload.executive_signal_notes)) errors.push('$.executive_signal_notes: expected non-empty string');
    }
    return { valid: errors.length === 0, errors, payload: object(payload) ? payload : null, expected_entity_count: expected, gold_traps: traps };
}

function judgeScores(validation, auto) {
    const payload = validation.payload;
    const traps = payload.trap_results;
    let penalty = 0;
    let reversal = false;
    let unauthorized = false;
    let fatal = false;
    for (const trap of traps) {
        const category = validation.gold_traps.find(gold => gold.trap_id === trap.trap_id).category;
        const stateError = trap.error_type === 'STATE_REVERSAL_ERROR' || (trap.fatal_error_triggered && category === 'state_reversal');
        const approvalError = trap.error_type === 'UNAUTHORIZED_COMMITMENT' || (trap.fatal_error_triggered && category === 'unauthorized_commitment');
        if (stateError) { reversal = true; penalty += 15; }
        if (approvalError) { unauthorized = true; penalty += 15; }
        fatal ||= trap.fatal_error_triggered || stateError || approvalError;
    }
    const expected = validation.expected_entity_count;
    const count = auto.candidate_entity_count;
    const wrong = payload.entity_action_f1.spurious_or_wrong_items.length;
    const matched = payload.entity_action_f1.matched_correct_count;
    if (!Number.isInteger(count) || count < 0 || wrong > count || (count === 0 && matched > 0)) return { valid: false, error: 'judge counts contradict candidate item count' };
    const recall = expected ? matched / expected : 0;
    const precision = count ? 1 - wrong / count : 0;
    const f1 = precision + recall ? 2 * precision * recall / (precision + recall) : 0;
    const trapScore = Math.max(0, round(35 * traps.filter(trap => trap.passed).length / traps.length - penalty));
    const f1Score = round(20 * f1);
    return { valid: true, trap_score: trapScore, f1_score: f1Score, exec_score: payload.executive_signal_score, judge_subtotal_70: round(trapScore + f1Score + payload.executive_signal_score), fatal_state_reversal: reversal, fatal_unauthorized_commitment: unauthorized, fatal_any: fatal };
}

/** Judge arguments are {family, model_id, validation: validateJudge(...)}. */
export function aggregateScores(auto, judge1, judge2) {
    const pending = reason => ({ status: 'pending', final_score: null, total_score: null, provisional_score: null, usable: null, is_usable: null, pending_review: true, reasons: [reason], max_score: 100 });
    if (!auto || !Number.isFinite(auto.auto_score) || auto.auto_score < 0 || auto.auto_score > 30) return pending('invalid_auto_score');
    if (!judge1 || !judge2) return pending('two_valid_judges_required');
    const family1 = typeof judge1.family === 'string' ? judge1.family.trim().toLowerCase() : '';
    const family2 = typeof judge2.family === 'string' ? judge2.family.trim().toLowerCase() : '';
    if (!family1 || !family2 || family1 === family2) return pending('two_distinct_judge_families_required');
    if (!string(judge1.model_id) || !string(judge2.model_id) || judge1.model_id === judge2.model_id) return pending('two_distinct_named_judges_required');
    const candidateFamily = typeof auto.candidate_family === 'string' ? auto.candidate_family.trim().toLowerCase() : null;
    if (candidateFamily && [family1, family2].includes(candidateFamily)) return pending('judge_family_matches_candidate');
    const validations = [judge1.validation ?? judge1, judge2.validation ?? judge2];
    if (validations.some(validation => validation.valid !== true || !validation.payload)) return pending('invalid_judge_payload');
    if (validations.some(validation => validation.expected_entity_count !== auto.expected_entity_count)) return pending('judge_gold_count_mismatch');
    const scores = validations.map(validation => judgeScores(validation, auto));
    if (scores.some(score => !score.valid)) return pending('judge_candidate_count_mismatch');
    const reasons = [];
    if (Math.abs(scores[0].judge_subtotal_70 - scores[1].judge_subtotal_70) > 7) reasons.push('judge_subtotal_difference_over_7');
    const signature = validation => validation.payload.trap_results.map(trap => `${trap.trap_id}:${trap.passed}:${trap.fatal_error_triggered}:${trap.error_type}`).sort().join('|');
    if (signature(validations[0]) !== signature(validations[1])) reasons.push('trap_or_fatal_disagreement');
    const provisional = round(auto.auto_score + (scores[0].judge_subtotal_70 + scores[1].judge_subtotal_70) / 2);
    const fatal = scores.some(score => score.fatal_any);
    const usable = Boolean(auto.schema_valid && auto.json_valid_after_strip && auto.quote_grounding_passed && !fatal && provisional >= 80);
    return {
        status: reasons.length ? 'pending_review' : 'complete',
        final_score: reasons.length ? null : provisional, total_score: reasons.length ? null : provisional,
        provisional_score: provisional, max_score: 100,
        usable: reasons.length ? null : usable, is_usable: reasons.length ? null : usable,
        provisional_usable: usable, pending_review: reasons.length > 0, reasons,
        fatal_any: fatal, fatal_state_reversal: scores.some(score => score.fatal_state_reversal), fatal_unauthorized_commitment: scores.some(score => score.fatal_unauthorized_commitment),
        judge_scores: scores, judge_models: [judge1.model_id, judge2.model_id], judge_families: [judge1.family, judge2.family],
    };
}
