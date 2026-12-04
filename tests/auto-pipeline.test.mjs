import test from 'node:test';
import assert from 'node:assert/strict';
import { fingerprint, findOriginalSwipe, matchCancelRegex } from '../auto-pipeline.js';

test('matchCancelRegex: empty or invalid input never matches', () => {
    assert.equal(matchCancelRegex('HTTP 503', []), null);
    assert.equal(matchCancelRegex('HTTP 503', null), null);
    assert.equal(matchCancelRegex('HTTP 503', '503'), null);
    assert.equal(matchCancelRegex(null, ['503']), null);
    assert.equal(matchCancelRegex('HTTP 503', ['', '   ', null, 42]), null);
});

test('matchCancelRegex: bare pattern matches anywhere in the draft', () => {
    assert.equal(matchCancelRegex('Error: upstream returned 503', ['503']), '503');
    assert.equal(matchCancelRegex('all good', ['503']), null);
});

test('matchCancelRegex: multiple patterns, first hit wins', () => {
    assert.equal(matchCancelRegex('rate limited: 429', ['503', '429', 'timeout']), '429');
});

test('matchCancelRegex: /pattern/flags literal form', () => {
    assert.equal(matchCancelRegex('ERROR 503', ['/error/i']), '/error/i');
    assert.equal(matchCancelRegex('ERROR 503', ['/error/']), null);
    assert.equal(matchCancelRegex('503', ['/503/']), '/503/');
});

test('matchCancelRegex: illegal regex is skipped without breaking valid ones', () => {
    assert.equal(matchCancelRegex('HTTP 503', ['(']), null);
    assert.equal(matchCancelRegex('HTTP 503', ['(', '\\d+']), '\\d+');
    assert.equal(matchCancelRegex('HTTP 503', ['/(/i', '503']), '503');
});

test('matchCancelRegex: global flag carries no lastIndex between calls', () => {
    const patterns = ['/503/g'];
    assert.equal(matchCancelRegex('503', patterns), '/503/g');
    assert.equal(matchCancelRegex('503', patterns), '/503/g');
});

test('matchCancelRegex: bare pattern with slashes stays a literal match', () => {
    assert.equal(matchCancelRegex('GET /api/v1 failed', ['/api/v1']), '/api/v1');
});

test('fingerprint: stable, string-only, content-sensitive', () => {
    assert.equal(fingerprint('draft'), fingerprint('draft'));
    assert.notEqual(fingerprint('draft'), fingerprint('draft!'));
    assert.equal(fingerprint(null), null);
    assert.equal(fingerprint(undefined), null);
    assert.match(fingerprint(''), /^0:\d+$/);
});

test('findOriginalSwipe: recorded hash wins over a stale index', () => {
    const swipes = ['gen1', 'draft', 'gen2'];
    const record = { originalHash: fingerprint('draft'), originalSwipe: 0 };
    assert.equal(findOriginalSwipe(swipes, record, 2), 1);
});

test('findOriginalSwipe: hash miss falls back to recorded index', () => {
    const swipes = ['draft', 'gen1', 'gen2'];
    const record = { originalHash: fingerprint('deleted'), originalSwipe: 0 };
    assert.equal(findOriginalSwipe(swipes, record, 2), 0);
});

test('findOriginalSwipe: both miss fall back to caller fallback', () => {
    const swipes = ['draft', 'gen1', 'gen2'];
    const record = { originalHash: fingerprint('deleted'), originalSwipe: 9 };
    assert.equal(findOriginalSwipe(swipes, record, 1), 1);
    assert.equal(findOriginalSwipe(swipes, null, 1), 1);
    assert.equal(findOriginalSwipe(swipes, {}, 1), 1);
});

test('findOriginalSwipe: unusable fallback returns null', () => {
    assert.equal(findOriginalSwipe(['a'], null, 5), null);
    assert.equal(findOriginalSwipe(['a'], undefined, null), null);
    assert.equal(findOriginalSwipe([], { originalSwipe: 0 }, 0), null);
    assert.equal(findOriginalSwipe(null, { originalSwipe: 0 }, 0), null);
});

test('findOriginalSwipe: multi-generation chain keeps pointing at the true draft', () => {
    // gen2 was rewritten from gen1; both records must resolve to swipe 0.
    const swipes = ['draft', 'gen1', 'gen2'];
    const gen1Record = { originalHash: fingerprint('draft'), originalSwipe: 0 };
    const gen2Record = { originalHash: fingerprint('draft'), originalSwipe: 0, sourceSwipe: 1, rewrittenSwipe: 2 };
    assert.equal(findOriginalSwipe(swipes, gen1Record, 1), 0);
    assert.equal(findOriginalSwipe(swipes, gen2Record, 2), 0);
    // After the draft swipe text is edited away, the recorded index still resolves.
    const edited = ['draft (edited)', 'gen1', 'gen2'];
    assert.equal(findOriginalSwipe(edited, gen2Record, 2), 0);
});
