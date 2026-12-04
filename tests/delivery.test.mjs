import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRewriteVersion, fingerprint, findOriginalSwipe } from '../auto-pipeline.js';

const KEY = 'auto_rewrite_revision';
const record = () => ({ id: 'job-1', automatic: true,
    timing: { startedAt: 1, rewriteStartedAt: 2, finishedAt: 3 }, stopped: false, mvuPending: false });

test('buildRewriteVersion: normal delivery creates draft + rewrite swipes', () => {
    const target = { name: 'Char', is_user: false, is_system: false, mes: 'draft text',
        send_date: 'date', gen_started: 'g1', gen_finished: 'g2', extra: {} };
    const final = buildRewriteVersion(structuredClone(target), 0, 'draft text', 'rewrite text', KEY, record());
    assert.equal(final.mes, 'rewrite text');
    assert.equal(final.name, 'Char');
    assert.deepEqual(final.swipes, ['draft text', 'rewrite text']);
    assert.equal(final.swipe_id, 1);
    assert.equal(final.swipe_info.length, 2);
    assert.equal(final.swipe_info[1].extra[KEY].id, 'job-1');
    const revision = final.extra[KEY];
    assert.equal(revision.originalSwipe, 0);
    assert.equal(revision.sourceSwipe, 0);
    assert.equal(revision.rewrittenSwipe, 1);
    assert.equal(revision.originalHash, fingerprint('draft text'));
    assert.equal(final.variables, undefined);
});

test('buildRewriteVersion: swipe delivery keeps old swipes, draft becomes the previous version', () => {
    const target = { name: 'Char', is_user: false, is_system: false, mes: 'draft text',
        send_date: 'date', extra: {},
        swipes: ['old one', 'old two', ''], swipe_id: 2,
        swipe_info: [{ n: 1 }, { n: 2 }, {}], variables: [{ a: 1 }, { b: 2 }, { c: 3 }] };
    const final = buildRewriteVersion(structuredClone(target), 2, 'draft text', 'rewrite text', KEY, record());
    assert.equal(final.mes, 'rewrite text');
    assert.deepEqual(final.swipes, ['old one', 'old two', 'draft text', 'rewrite text']);
    assert.equal(final.swipe_id, 3);
    assert.equal(final.swipe_info.length, 4);
    assert.deepEqual(final.swipe_info[0], { n: 1 });
    assert.equal(final.swipe_info[2].send_date, 'date');
    const revision = final.extra[KEY];
    assert.equal(revision.sourceSwipe, 2);
    assert.equal(revision.rewrittenSwipe, 3);
    assert.equal(revision.originalHash, fingerprint('draft text'));
    assert.equal(findOriginalSwipe(final.swipes, revision, 3), 2);
    // Per-swipe variables: old slots cloned, the rewrite inherits the draft slot.
    assert.deepEqual(final.variables, [{ a: 1 }, { b: 2 }, { c: 3 }, { c: 3 }]);
});

test('buildRewriteVersion: multi-generation chain keeps pointing at the true draft', () => {
    const parent = { id: 'job-0', originalSwipe: 0, originalHash: fingerprint('true draft'),
        sourceSwipe: 0, rewrittenSwipe: 1, automatic: true };
    const target = { name: 'Char', is_user: false, is_system: false, mes: 'rewrite one',
        send_date: 'date', extra: { [KEY]: parent },
        swipes: ['true draft', 'rewrite one', ''], swipe_id: 2 };
    const final = buildRewriteVersion(structuredClone(target), 2, 'draft two', 'rewrite two', KEY, record());
    assert.deepEqual(final.swipes, ['true draft', 'rewrite one', 'draft two', 'rewrite two']);
    assert.equal(final.swipe_id, 3);
    const revision = final.extra[KEY];
    assert.equal(revision.id, 'job-1');
    assert.equal(revision.originalSwipe, 0);
    assert.equal(revision.originalHash, fingerprint('true draft'));
    assert.equal(findOriginalSwipe(final.swipes, revision, 3), 0);
});

test('buildRewriteVersion: does not mutate the draft snapshot fields it clones from', () => {
    const snapshot = { mes: 'draft text', send_date: 'date', extra: { keep: { deep: true } } };
    const final = buildRewriteVersion(snapshot, 0, 'draft text', 'rewrite text', KEY, record());
    assert.notEqual(final.extra, snapshot.extra);
    assert.notEqual(final.extra.keep, snapshot.extra.keep);
    assert.deepEqual(final.extra.keep, { deep: true });
    assert.equal(final.gen_started, undefined);
    assert.equal(final.swipe_info[0].send_date, 'date');
});
