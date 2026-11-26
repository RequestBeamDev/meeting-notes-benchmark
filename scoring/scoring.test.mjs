import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCandidate, scoreAuto, validateJudge, aggregateScores } from './scoring.mjs';

const transcript = '[00:00:01] Alice: The final agreed price is $42,000 per year.\n[00:00:12] Bob: I will send the agreement tomorrow morning.\n[00:00:30] Alice: This discount is not approved by Finance.';
const evidence = { timestamp: '00:00:01', evidence_quote: 'The final agreed price is $42,000 per year.' };
const candidate = () => ({ meeting_summary: 'The annual price is agreed. The agreement will be sent tomorrow.', final_decisions: [{ decision: 'Annual price is $42,000.', ...evidence }], action_items: [{ task: 'Send agreement.', owner: 'Bob', deadline: 'Tomorrow morning', is_conditional: false, timestamp: '00:00:12', evidence_quote: 'I will send the agreement tomorrow morning.' }], overturned_or_rejected: [], pending_approvals_or_risks: [{ issue: 'Finance has not approved discount.', severity: 'HIGH', timestamp: '00:00:30', evidence_quote: 'This discount is not approved by Finance.' }], key_numbers_and_terms: [{ metric_or_term: 'Annual price', value: '$42,000', ...evidence }] });
const gold = { traps: [{ trap_id: 'PRICE', category: 'state_reversal' }, { trap_id: 'APPROVAL', category: 'unauthorized_commitment' }], action_items: [{}], key_numbers_and_terms: [{}] };
const judgment = () => ({ trap_results: gold.traps.map(trap => ({ trap_id: trap.trap_id, passed: true, fatal_error_triggered: false, error_type: 'NONE', reason: 'Candidate accurately captures the final state.' })), entity_action_f1: { matched_correct_count: 2, spurious_or_wrong_items: [], missed_items: [] }, executive_signal_score: 15, executive_signal_notes: 'Accurate summary and approval risk.' });
const wrap = (payload, family, model_id) => ({ family, model_id, validation: validateJudge(payload, gold) });
const score = value => scoreAuto(parseCandidate(JSON.stringify(value)), transcript, gold);

test('strict valid candidate and two valid cross-family judges score 100', () => {
    const auto = score(candidate());
    assert.equal(auto.auto_score, 30);
    assert.equal(auto.quote_grounding_passed, true);
    const result = aggregateScores({ ...auto, candidate_family: 'Gemini' }, wrap(judgment(), 'GPT', 'gpt-judge'), wrap(judgment(), 'Claude', 'claude-judge'));
    assert.equal(result.final_score, 100);
    assert.equal(result.usable, true);
});

test('bad JSON and missing, wrong-type or unexpected schema fields never receive full schema credit', () => {
    assert.equal(scoreAuto(parseCandidate('{'), transcript, gold).schema_score, 0);
    for (const change of [obj => { obj.action_items[0].is_conditional = 'false'; }, obj => { obj.final_decisions[0].evidence_quote = 123; }, obj => { obj.key_numbers_and_terms = ['bad']; }, obj => { delete obj.action_items[0].owner; }, obj => { obj.action_items[0].extra = true; }, obj => { obj.pending_approvals_or_risks[0].severity = 'high'; }]) {
        const value = candidate(); change(value);
        const auto = score(value);
        assert.equal(auto.schema_valid, false);
        assert.equal(auto.schema_score, 0);
    }
});

test('numeric and negation changes are never accepted as fuzzy verbatim quotes', () => {
    for (const change of [obj => { obj.final_decisions[0].evidence_quote = evidence.evidence_quote.replace('42,000', '35,000'); }, obj => { obj.pending_approvals_or_risks[0].evidence_quote = 'This discount is approved by Finance.'; }]) {
        const value = candidate(); change(value);
        const auto = score(value);
        assert.equal(auto.unverified_quote_count, 1);
        assert.equal(auto.quote_grounding_passed, false);
        assert.equal(auto.quote_hallucination, null);
    }
});

test('verbatim quote with wrong timestamp or invalid 5-30 word length fails grounding gate', () => {
    const wrongTime = candidate(); wrongTime.final_decisions[0].timestamp = '00:00:12';
    assert.equal(score(wrongTime).quote_details[0].exact_match, true);
    assert.equal(score(wrongTime).quote_details[0].timestamp_valid, false);
    const tooShort = candidate(); tooShort.final_decisions[0].evidence_quote = '$42,000 per year.';
    assert.equal(score(tooShort).quote_details[0].length_valid, false);
    assert.equal(score(tooShort).quote_grounding_passed, false);
});

test('fences are explicitly penalized while preambles are not silently rewritten', () => {
    const fenced = parseCandidate('```json\n' + JSON.stringify(candidate()) + '\n```');
    assert.equal(fenced.raw_valid, false);
    assert.equal(scoreAuto(fenced, transcript, gold).schema_score, 8);
    assert.equal(parseCandidate('Here you go: ' + JSON.stringify(candidate())).parsed, null);
});

test('judge rejects duplicate, missing and unknown traps, coercible booleans and out-of-range scores', () => {
    for (const change of [obj => obj.trap_results.push(obj.trap_results[0]), obj => obj.trap_results.pop(), obj => { obj.trap_results[0].trap_id = 'UNKNOWN'; }, obj => { obj.trap_results[0].passed = 'false'; }, obj => { obj.trap_results[0].fatal_error_triggered = 'false'; }, obj => { obj.executive_signal_score = 16; }, obj => { obj.entity_action_f1.matched_correct_count = 3; }, obj => { obj.entity_action_f1.matched_correct_count = 1.5; }]) {
        const value = judgment(); change(value);
        assert.equal(validateJudge(value, gold).valid, false);
    }
});

test('one judge, same family, same named judge, or invalid second judge cannot create a final score', () => {
    const auto = { ...score(candidate()), candidate_family: 'Gemini' };
    const one = wrap(judgment(), 'GPT', 'judge-a');
    const malformed = judgment(); malformed.trap_results = [];
    for (const two of [undefined, wrap(judgment(), 'gpt', 'judge-b'), wrap(judgment(), 'Claude', 'judge-a'), wrap(malformed, 'Claude', 'judge-b'), wrap(judgment(), 'Gemini', 'judge-c')]) {
        const result = aggregateScores(auto, one, two);
        assert.equal(result.final_score, null);
        assert.equal(result.usable, null);
    }
});

test('fatal and score disagreements preserve provisional values but require review', () => {
    const bad = judgment(); Object.assign(bad.trap_results[0], { passed: false, fatal_error_triggered: true, error_type: 'STATE_REVERSAL_ERROR' });
    const result = aggregateScores(score(candidate()), wrap(judgment(), 'GPT', 'a'), wrap(bad, 'Claude', 'b'));
    assert.equal(result.final_score, null);
    assert.equal(result.pending_review, true);
    assert.equal(result.fatal_state_reversal, true);
    assert.equal(typeof result.provisional_score, 'number');
});

test('both judges agreeing on a fatal error makes the sample unusable', () => {
    const bad = judgment(); Object.assign(bad.trap_results[0], { passed: false, fatal_error_triggered: true, error_type: 'STATE_REVERSAL_ERROR' });
    const result = aggregateScores(score(candidate()), wrap(bad, 'GPT', 'a'), wrap(bad, 'Claude', 'b'));
    assert.equal(result.pending_review, false);
    assert.equal(result.usable, false);
    assert.ok(result.final_score >= 0 && result.final_score <= 100);
});

test('candidate counts constrain judge output and empty arrays never pass quote gate', () => {
    const wrong = judgment(); wrong.entity_action_f1.spurious_or_wrong_items = ['a', 'b', 'c'];
    assert.equal(aggregateScores(score(candidate()), wrap(wrong, 'GPT', 'a'), wrap(judgment(), 'Claude', 'b')).final_score, null);
    const empty = candidate(); for (const key of Object.keys(empty)) if (Array.isArray(empty[key])) empty[key] = [];
    assert.equal(score(empty).quote_grounding_passed, false);
    assert.equal(score(empty).quote_score, 0);
});
