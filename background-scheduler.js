// Queue lifecycle work as a task, not a paint callback. A worker-backed retry
// avoids relying exclusively on aggressively throttled window timers while the
// page is hidden. A frozen/discarded browser page can still suspend everything.
let delayWorker, delayWorkerUrl, delayUnsupported = false, nextDelay = 0;
const delays = new Map();

export function backgroundDelay(milliseconds) {
    return new Promise(resolve => {
        const id = ++nextDelay;
        delays.set(id, { resolve });
        const complete = () => {
            const pending = delays.get(id);
            if (!pending) return;
            delays.delete(id); pending.resolve();
        };
        if (document.hidden && !delayUnsupported) {
            try {
                if (!delayWorker) {
                    delayWorkerUrl = URL.createObjectURL(new Blob([
                        'onmessage = ({data}) => setTimeout(() => postMessage(data.id), data.delay);',
                    ], { type: 'application/javascript' }));
                    delayWorker = new Worker(delayWorkerUrl);
                    delayWorker.onmessage = ({ data }) => {
                        const pending = delays.get(data);
                        if (pending) { delays.delete(data); pending.resolve(); }
                    };
                    delayWorker.onerror = () => { delayUnsupported = true; disposeBackgroundDelays(); };
                }
                delayWorker.postMessage({ id, delay: Math.max(1000, milliseconds) });
                return;
            } catch { delayUnsupported = true; }
        }
        delays.get(id).timer = setTimeout(complete, milliseconds);
    });
}

export function disposeBackgroundDelays() {
    delayWorker?.terminate(); delayWorker = null;
    if (delayWorkerUrl) { URL.revokeObjectURL(delayWorkerUrl); delayWorkerUrl = null; }
    for (const pending of delays.values()) { clearTimeout(pending.timer); pending.resolve(); }
    delays.clear();
}
