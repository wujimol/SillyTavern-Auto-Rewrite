// Pure helpers for the automatic rewrite pipeline. Keep this module free of
// host imports so it can be unit-tested with plain Node (node --test).

export function fingerprint(text) {
    // Native swipe generation can temporarily expose an unfilled array slot.
    if (typeof text !== 'string') return null;
    let value = 2166136261;
    for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
    return `${text.length}:${value >>> 0}`;
}

// Locate the true first draft among a message's swipes. The recorded hash is
// authoritative; a stale recorded index is only a fallback, then the caller's
// own fallback (usually the swipe the current rewrite started from).
export function findOriginalSwipe(swipes, record, fallback = null) {
    if (!Array.isArray(swipes) || !swipes.length) return null;
    if (record?.originalHash) {
        const byHash = swipes.findIndex(text => fingerprint(text) === record.originalHash);
        if (byHash >= 0) return byHash;
    }
    if (Number.isInteger(record?.originalSwipe) && record.originalSwipe >= 0 && record.originalSwipe < swipes.length) {
        return record.originalSwipe;
    }
    return Number.isInteger(fallback) && fallback >= 0 && fallback < swipes.length ? fallback : null;
}

// Per-swipe metadata snapshot shared by the collapse and intercept commits.
export function swipeVersionInfo(message) {
    return { send_date: message.send_date, gen_started: message.gen_started, gen_finished: message.gen_finished,
        extra: structuredClone(message.extra ?? {}) };
}

// Shared version construction for automatic intercept delivery: the delivered
// message keeps the first draft as the previous swipe and points the current
// swipe at the rewritten text, with swipe_info, the revision record and
// per-swipe variables prepared in one pass. Pure and synchronous so both the
// legacy MESSAGE_RECEIVED commit (commitIntercept) and the host prepareReply
// hook (commitDelivery) build identical version lists, and so plain Node can
// unit-test the construction. `snapshot` must be a mutable clone of the
// delivered message; the caller decides how to write the result back.
// - normal delivery: the target has no swipes yet, the draft text becomes
//   swipe 0 and the rewrite swipe 1.
// - swipe delivery: the target already has the old swipes plus the freshly
//   appended current (empty) slot at sourceSwipe; the draft fills that slot
//   and the rewrite is appended after it.
export function buildRewriteVersion(snapshot, sourceSwipe, draftText, finalText, revisionKey, record) {
    snapshot.swipes ??= [snapshot.mes];
    if (!snapshot.swipes.length) snapshot.swipes.push(snapshot.mes);
    snapshot.swipes[sourceSwipe] = draftText;
    snapshot.swipe_info = snapshot.swipes.map((_, i) => structuredClone(snapshot.swipe_info?.[i] ?? {}));
    snapshot.swipe_info[sourceSwipe] = swipeVersionInfo(snapshot);
    const final = { ...snapshot, mes: finalText };
    final.extra = structuredClone(snapshot.extra ?? {});
    const originalSwipe = findOriginalSwipe(snapshot.swipes, snapshot.extra?.[revisionKey], sourceSwipe);
    final.extra[revisionKey] = { ...record, originalSwipe, originalHash: fingerprint(snapshot.swipes[originalSwipe]),
        sourceSwipe, rewrittenSwipe: snapshot.swipes.length };
    final.swipes = [...snapshot.swipes, finalText];
    final.swipe_id = snapshot.swipes.length;
    final.swipe_info = [...snapshot.swipe_info, swipeVersionInfo(final)];
    // Keep the per-swipe variable snapshots aligned; MVU's own receive listener
    // re-parses the final text into the new slot after delivery.
    if (Array.isArray(snapshot.variables)) {
        final.variables = [...snapshot.variables.map(value => structuredClone(value)), structuredClone(snapshot.variables[sourceSwipe] ?? {})];
    }
    return final;
}

const REGEX_LITERAL = /^\/(.*)\/([dgimsuvy]*)$/;

function compileCancelRegex(raw) {
    if (typeof raw !== 'string') return null;
    const line = raw.trim();
    if (!line) return null;
    const literal = line.match(REGEX_LITERAL);
    const source = literal ? literal[1] : line;
    if (!source) return null;
    try {
        // A fresh instance per call: /g or /y must never carry lastIndex over.
        return new RegExp(source, literal ? literal[2] : '');
    } catch (error) {
        console.warn('[Auto Rewrite] 忽略非法的取消自动重写正则:', line, error);
        return null;
    }
}

// Returns the first pattern line that matches the received draft, or null.
export function matchCancelRegex(text, patterns) {
    if (typeof text !== 'string' || !Array.isArray(patterns)) return null;
    for (const raw of patterns) {
        const regex = compileCancelRegex(raw);
        if (regex?.test(text)) return raw.trim();
    }
    return null;
}
