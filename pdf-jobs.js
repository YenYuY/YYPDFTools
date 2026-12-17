// One heavy export at a time across tools. Each job owns a fresh worker, so
// terminating it also releases the high-water mark of its WASM heap.
let active = false;

export function pdfError(error) {
    const t = window.YYYTools.t;
    if (error?.name === 'PasswordException') return t('err_pdf_locked');
    if (error?.name === 'RangeError') return t('err_pdf_memory');
    return error?.code?.startsWith?.('err_pdf_') ? t(error.code) : error.message || String(error);
}

export async function runPdfJob(job, { signal, progress, getPage } = {}) {
    if (active) throw new Error(window.YYYTools.t('err_pdf_busy'));
    signal?.throwIfAborted();
    active = true;
    let worker;
    let abort;
    try {
        try {
            worker = new Worker(new URL('./pdf-worker.js', import.meta.url));
        } catch {
            throw new Error(window.YYYTools.t('err_pdf_worker'));
        }
        return await new Promise((resolve, reject) => {
            const fail = (code = 'err_pdf_worker') => reject(Object.assign(new Error(code), { code }));
            abort = () => reject(signal.reason);
            signal?.addEventListener('abort', abort, { once: true });
            worker.onerror = event => { event.preventDefault(); fail(); };
            worker.onmessageerror = () => fail();
            worker.onmessage = async ({ data }) => {
                try {
                    if (data.type === 'progress') progress?.(data.percent);
                    else if (data.type === 'page') {
                        // Backpressure: only produce the next page once the last
                        // one has been encoded and added to the output Blob.
                        const page = await getPage(data.number, data.geometry);
                        if (worker) worker.postMessage(page, page.pixels ? [page.pixels.buffer] : []);
                    } else if (data.type === 'done') resolve(data);
                    else fail(data.code);
                } catch (error) { reject(error); }
            };
            worker.postMessage(job);
        });
    } finally {
        signal?.removeEventListener('abort', abort);
        worker?.terminate();
        worker = null;
        active = false;
    }
}

// PDF.js takes ownership of data buffers. Keep only the File for later exports.
// For large inputs, answer range requests locally instead of eagerly reading
// another complete copy on the main thread.
export async function openPdf(file) {
    const { pdfjsLib } = window;
    const options = { isEvalSupported: false };
    const block = 1024 * 1024;
    if (!file.size || file.size <= 8 * block || !pdfjsLib.PDFDataRangeTransport) {
        return pdfjsLib.getDocument({ ...options, data: new Uint8Array(await file.arrayBuffer()) });
    }
    const first = new Uint8Array(await file.slice(0, block).arrayBuffer());
    const range = new pdfjsLib.PDFDataRangeTransport(file.size, first, true);
    let closed = false;
    let rejectRead;
    const readFailure = new Promise((_, reject) => { rejectRead = reject; });
    range.abort = () => { closed = true; };
    range.requestDataRange = async (begin, end) => {
        try {
            const bytes = new Uint8Array(await file.slice(begin, end).arrayBuffer());
            if (bytes.length !== end - begin) throw new Error('Incomplete PDF range');
            if (!closed) range.onDataRange(begin, bytes);
        } catch (error) {
            if (closed) return;
            rejectRead(error);
            await destroy().catch(() => {});
        }
    };
    const task = pdfjsLib.getDocument({
        ...options, range, rangeChunkSize: block, disableAutoFetch: true, disableStream: true
    });
    // The range API has no error callback. Reject an in-flight open as well
    // as destroying the reader when a File becomes unreadable.
    let destroying;
    function destroy() {
        closed = true;
        return destroying ??= task.destroy();
    }
    return {
        promise: Promise.race([task.promise, readFailure]),
        destroy,
        get destroyed() { return closed; }
    };
}
