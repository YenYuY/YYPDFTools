// Classic worker for the unmodified Emscripten and pdf-lib distributions.
// No user names, command lines, passwords or raw engine errors leave the worker.
const fail = code => { throw Object.assign(new Error(code), { code }); };
const progress = percent => self.postMessage({ type: 'progress', percent });

async function qpdf(job) {
    try { importScripts('./vendor/qpdf/qpdf.js'); }
    catch { fail('err_pdf_worker'); }
    let passwordError = false;
    let memoryError = false;
    function log(line) {
        if (/invalid password|incorrect password/i.test(line)) passwordError = true;
        if (/out of memory|bad_alloc|cannot enlarge memory/i.test(line)) memoryError = true;
        const match = /write progress: (\d+)%/.exec(line);
        if (match) progress(Number(match[1]));
    }
    const engine = await Module({
        locateFile: path => new URL('./vendor/qpdf/' + path, self.location.href).href,
        noFSInit: true, noInitialRun: true
    }).catch(() => fail('err_pdf_worker'));
    const { FS, WORKERFS } = engine;
    // Capture stderr before it reaches the console. Retain one bounded line.
    let line = '';
    function stderr(byte) {
        if (byte === 10 || byte === null) { log(line); line = ''; }
        else if (line.length < 512) line += String.fromCharCode(byte);
    }
    // qpdf accepts "-" as a sequential output. Snapshot each full block
    // into a Blob instead of growing a contiguous in-memory filesystem file.
    const chunks = [];
    const buffer = new Uint8Array(1024 * 1024);
    let used = 0;
    function write(byte) {
        if (byte === null) return;
        buffer[used++] = byte;
        if (used === buffer.length) {
            chunks.push(new Blob([buffer]));
            used = 0;
        }
    }
    FS.init(null, write, stderr);
    const files = job.files || [job.file];
    const blobs = files.map((data, i) => ({ name: i + '.pdf', data }));
    const input = '/in/0.pdf';
    FS.mkdir('/in');
    FS.mount(WORKERFS, { blobs }, '/in');
    try {
        let args;
        switch (job.kind) {
            case 'unlock':
                if (!job.password || /[\r\n\0]/.test(job.password)) fail('err_pdf_password');
                FS.writeFile('/password', new TextEncoder().encode(job.password));
                args = [input, '--password-file=/password', '--decrypt'];
                break;
            case 'compress':
                args = [input, '--object-streams=generate', '--compress-streams=y',
                    '--recompress-flate', '--compression-level=9'];
                break;
            case 'merge':
                args = ['--empty', '--pages', ...blobs.map(blob => '/in/' + blob.name), '--'];
                break;
            case 'organize':
                args = ['--empty', '--pages', input, job.pages.join(','), '--'];
                break;
            default: fail('err_pdf_worker');
        }
        if (job.kind !== 'compress') args.push('--stream-data=preserve');
        const status = engine.callMain([...args, '--progress', '-']);
        if (status !== 0 && status !== 3) fail('err_pdf_invalid');
        const size = chunks.length * buffer.length + used;
        if (!size) fail('err_pdf_invalid');
        if (job.kind === 'compress' && size >= job.file.size) return { unchanged: true };
        if (used) chunks.push(new Blob([buffer.subarray(0, used)]));
        return { blob: new Blob(chunks, { type: 'application/pdf' }), warning: status === 3 };
    } catch (error) {
        if (passwordError) fail(job.kind === 'unlock' ? 'err_pdf_password' : 'err_pdf_locked');
        if (memoryError) fail('err_pdf_memory');
        throw error;
    } finally {
        if (job.kind === 'unlock') {
            try { FS.unlink('/password'); } catch { /* may not have been created */ }
        }
        FS.unmount('/in');
    }
}

// pdf-lib's cooperative yields help on a UI thread. Inside a dedicated
// worker we can parse and serialize continuously, including long documents.
async function loadPdf(file) {
    return PDFLib.PDFDocument.load(await file.arrayBuffer(), {
        updateMetadata: false, parseSpeed: PDFLib.ParseSpeeds.Fastest
    });
}

async function savePdf(pdf) {
    return pdf.save({ objectsPerTick: Infinity, updateFieldAppearances: false });
}

async function rotate(job) {
    const pdf = await loadPdf(job.file);
    for (const page of pdf.getPages()) {
        const angle = page.getRotation().angle + job.angle;
        page.setRotation(PDFLib.degrees(((angle % 360) + 360) % 360));
    }
    return { blob: new Blob([await savePdf(pdf)], { type: 'application/pdf' }) };
}

async function split(job, createZip) {
    const { PDFDocument } = PDFLib;
    const source = await loadPdf(job.file);
    const zip = job.outputs.length > 1 ? await createZip() : null;
    for (const [index, { name, start, end }] of job.outputs.entries()) {
        const doc = await PDFDocument.create();
        const indices = Array.from({ length: end - start + 1 }, (_, i) => start - 1 + i);
        const pages = await doc.copyPages(source, indices);
        pages.forEach(page => doc.addPage(page));
        const bytes = await savePdf(doc);
        if (!zip) return { blob: new Blob([bytes], { type: 'application/pdf' }) };
        await zip.add(name, bytes);
        progress(Math.round(100 * (index + 1) / job.outputs.length));
    }
    return { blob: zip.finish() };
}

function requestPage(number, geometry) {
    return new Promise(resolve => {
        self.onmessage = ({ data }) => resolve(data);
        self.postMessage({ type: 'page', number, geometry });
    });
}

async function watermark(job) {
    const { watermarkPageGeometry, watermarkOverlayPlacement } = await import('./pdf-watermark-core.js');
    const pdf = await loadPdf(job.file);
    const images = new Map();
    for (const [index, pageIndex] of job.indices.entries()) {
        const page = pdf.getPage(pageIndex);
        const geometry = watermarkPageGeometry(page);
        const key = geometry.displayWidth + ',' + geometry.displayHeight;
        if (!images.has(key)) {
            const { blob } = await requestPage(pageIndex + 1, geometry);
            const image = await pdf.embedPng(await blob.arrayBuffer());
            await image.embed();
            images.set(key, image);
        }
        const { angle, ...placement } = watermarkOverlayPlacement(geometry);
        page.drawImage(images.get(key), { ...placement, rotate: PDFLib.degrees(angle) });
        progress(100 * (index + 1) / job.indices.length);
    }
    const bytes = await savePdf(pdf);
    return { blob: new Blob([bytes], { type: 'application/pdf' }) };
}

async function imagesToPdf(job) {
    const pdf = await PDFLib.PDFDocument.create();
    for (let number = 1; number <= job.count; number++) {
        const { blob } = await requestPage(number);
        const bytes = await blob.arrayBuffer();
        const image = blob.type === 'image/png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
        const { width, height } = image;
        pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
        // Flush decoded PNG data now instead of keeping all raw pages until save.
        await image.embed();
        progress(100 * number / job.count);
    }
    return { blob: new Blob([await savePdf(pdf)], { type: 'application/pdf' }) };
}

async function processJob(job) {
    if (['rotate', 'imagePdf', 'split', 'watermark'].includes(job.kind)) {
        importScripts('./vendor/pdf-lib/pdf-lib.min.js');
    }
    if (job.kind === 'rotate') return rotate(job);
    if (job.kind === 'imagePdf') return imagesToPdf(job);
    if (job.kind === 'watermark') return watermark(job);
    if (['unlock', 'compress', 'merge', 'organize'].includes(job.kind)) return qpdf(job);
    const { createZip, createImagePdf } = await import('./pdf-output.js');
    if (job.kind === 'split') return split(job, createZip);
    if (!['images', 'raster', 'redact'].includes(job.kind)) fail('err_pdf_worker');
    const images = job.kind === 'images';
    const output = images ? await createZip() : await createImagePdf(job.kind === 'redact');
    for (let number = 1; number <= job.count; number++) {
        const page = await requestPage(number);
        if (images) await output.add(page.name, page.blob);
        else await output.add(page);
        progress(100 * number / job.count);
    }
    return { blob: output.finish() };
}

self.onmessage = async ({ data }) => {
    self.onmessage = null;
    try {
        const result = await processJob(data);
        self.postMessage({ type: 'done', ...result });
    } catch (error) {
        const memory = error instanceof RangeError || /out of memory|memory access out of bounds/i.test(error?.message);
        let code = 'err_pdf_invalid';
        if (typeof error?.code === 'string' && error.code.startsWith('err_pdf_')) code = error.code;
        else if (memory) code = 'err_pdf_memory';
        else if (/encrypted/i.test(error?.message)) code = 'err_pdf_locked';
        else if (error?.name === 'NetworkError' || error instanceof TypeError) code = 'err_pdf_worker';
        self.postMessage({ type: 'error', code });
    }
};
