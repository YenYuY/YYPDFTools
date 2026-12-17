import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { inflateSync } from 'node:zlib';
import { createImagePdf, createZip } from '../pdf-output.js';
import { runPdfJob, openPdf } from '../pdf-jobs.js';

const require = createRequire(import.meta.url);
const { PDFDocument, PDFName, degrees } = require('../vendor/pdf-lib/pdf-lib.min.js');
const read = path => readFileSync(new URL('../' + path, import.meta.url));
const { instance: { exports: kernel } } = await WebAssembly.instantiate(read('rust/pdf_kernels.wasm'));
const block = new Uint8Array(kernel.memory.buffer, kernel.scratch(), kernel.capacity());

test('Rust CRC-32 accepts arbitrary block boundaries and rejects out-of-range lengths', () => {
    for (let split = 0; split <= 9; split++) {
        const input = new TextEncoder().encode('123456789');
        block.set(input.subarray(0, split));
        const crc = kernel.crc32(0, split);
        block.set(input.subarray(split));
        assert.equal(kernel.crc32(crc, input.length - split) >>> 0, 0xcbf43926);
    }
    assert.throws(() => kernel.crc32(0, block.length + 1), WebAssembly.RuntimeError);
});

test('ZIP store handles UTF-8 paths, blobs, multi-block checksums and offsets', async () => {
    const zip = await createZip(kernel);
    const name = '測試.pdf';
    const bytes = new Uint8Array(2 * block.length + 13).fill(0x33);
    await zip.add(name, new Blob([bytes]));
    await zip.add('two.jpg', Uint8Array.of(9, 8));
    const archive = Buffer.from(await zip.finish().arrayBuffer());
    const end = archive.length - 22;
    const dir = archive.readUInt32LE(end + 16);
    assert.equal(archive.readUInt32LE(end), 0x06054b50);
    assert.equal(archive.readUInt16LE(end + 10), 2);
    assert.equal(archive.readUInt32LE(dir), 0x02014b50);
    assert.equal(archive.readUInt16LE(dir + 8), 0x800);
    assert.equal(archive.toString('utf8', dir + 46, dir + 46 + Buffer.byteLength(name)), name);
    assert.equal(archive.readUInt32LE(dir + 16), archive.readUInt32LE(14));
    assert.equal(archive.readUInt32LE(14), 0x1f1fbd19);
    const second = archive.readUInt32LE(dir + 46 + Buffer.byteLength(name) + 42);
    assert.equal(second, 30 + Buffer.byteLength(name) + bytes.length);
    assert.equal(archive.readUInt32LE(second), 0x04034b50);
    await assert.rejects(zip.add('x'.repeat(65536), bytes), { code: 'err_pdf_zip_limit' });
});

test('image-only PDF writes opaque RGB losslessly across blocks with no source objects', async () => {
    const pdf = await createImagePdf(true, kernel);
    const width = 257, height = 256;
    const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
    pixels.set([1, 2, 3, 255, 0, 0, 0, 255]);
    pixels.set([5, 6, 7, 255], pixels.length - 4);
    await pdf.add({ pixels, width, height, pixelWidth: width, pixelHeight: height });
    await pdf.add({ pixels, width: 600.5, height: 800, pixelWidth: width, pixelHeight: height });
    const doc = await PDFDocument.load(await pdf.finish().arrayBuffer(), { updateMetadata: false });
    assert.equal(doc.getPageCount(), 2);
    assert.equal(doc.getPage(1).getWidth(), 600.5);
    assert.equal(doc.catalog.has(PDFName.of('AcroForm')), false);
    const image = doc.getPage(0).node.Resources().lookup(PDFName.of('XObject')).lookup(PDFName.of('Im0'));
    const rgb = inflateSync(image.getContents());
    assert.equal(rgb.length, width * height * 3);
    assert.deepEqual([...rgb.subarray(0, 6)], [1, 2, 3, 0, 0, 0]);
    assert.deepEqual([...rgb.subarray(-3)], [5, 6, 7]);
    pixels[3] = 0;
    await assert.rejects(pdf.add({ pixels, width, height, pixelWidth: width, pixelHeight: height }), /opaque/);
});

test('worker is terminated on cancellation, failure and success, and only one export can run', async t => {
    const workers = [];
    globalThis.window = { YYYTools: { t: key => key } };
    globalThis.Worker = class {
        constructor() { workers.push(this); }
        postMessage(data) { this.job = data; }
        terminate() { this.stopped = true; }
    };
    t.after(() => { delete globalThis.Worker; delete globalThis.window; });
    const controller = new AbortController();
    const pending = runPdfJob({ kind: 'compress' }, { signal: controller.signal });
    await assert.rejects(runPdfJob({ kind: 'merge' }), /err_pdf_busy/);
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    const failed = runPdfJob({ kind: 'unlock' });
    workers[1].onmessage({ data: { type: 'error', code: 'err_pdf_password' } });
    await assert.rejects(failed, /err_pdf_password/);
    const ok = runPdfJob({ kind: 'rotate' });
    workers[2].onmessage({ data: { type: 'done', blob: new Blob(['PDF']) } });
    assert.equal((await ok).blob.size, 3);
    assert.ok(workers.every(worker => worker.stopped));
});

test('large previews read only requested ranges and ignore late reads after abort', async t => {
    let lastRange, options;
    globalThis.window = {
        pdfjsLib: {
            PDFDataRangeTransport: class {
                constructor(length, initial) { this.length = length; this.initial = initial; }
                onDataRange(start, bytes) { lastRange = { start, bytes }; }
            },
            getDocument(opts) { options = opts; return { promise: Promise.resolve() }; }
        }
    };
    t.after(() => { delete globalThis.window; });
    const file = new Blob([new Uint8Array(9 * 1024 * 1024), 'end']);
    file.arrayBuffer = () => assert.fail('Unexpected full read');
    await openPdf(file);
    const { range, disableAutoFetch, isEvalSupported } = options;
    assert.equal(range.initial.length, 1024 * 1024);
    assert.equal(disableAutoFetch, true);
    assert.equal(isEvalSupported, false);
    await range.requestDataRange(file.size - 3, file.size);
    assert.equal(new TextDecoder().decode(lastRange.bytes), 'end');
    const late = range.requestDataRange(0, 7);
    range.abort();
    await late;
    assert.equal(lastRange.start, file.size - 3);
});

// Run the real worker and QPDF WASM without a browser or network. Supply a
// synchronous test FileReader for Emscripten's read-only WORKERFS mount.
const wasm = read('vendor/qpdf/qpdf.wasm');
const workerSource = read('pdf-worker.js').toString();
async function runWorker(kind, bytes, options = {}) {
    const messages = [];
    const file = {
        size: bytes.length,
        async arrayBuffer() { return bytes.slice().buffer; },
        slice(start, end) {
            const data = bytes.slice(start, end);
            return { size: data.length, data };
        }
    };
    const context = vm.createContext({
        console, URL, TextEncoder, TextDecoder, Blob, WebAssembly, Response, ArrayBuffer, Uint8Array, setTimeout, clearTimeout,
        WorkerGlobalScope: class {},
        FileReaderSync: class { readAsArrayBuffer(part) { return part.data; } },
        location: { href: 'https://example.invalid/pdf-worker.js' },
        crypto: globalThis.crypto, performance,
        fetch: async () => new Response(wasm, { headers: { 'Content-Type': 'application/wasm' } }),
        importScripts(path) { vm.runInContext(read(path).toString(), context); },
        postMessage(data) { messages.push(data); }
    });
    context.self = context;
    vm.runInContext(workerSource, context);
    await context.onmessage({ data: { kind, file, ...options } });
    return messages;
}

async function fixture() {
    const pdf = await PDFDocument.create();
    for (const angle of [0, 90, 270]) {
        const page = pdf.addPage([300, 200]);
        page.setRotation(degrees(angle));
        page.drawText('Searchable original', { x: 10, y: 40 });
    }
    const field = pdf.getForm().createTextField('test');
    field.setText('intact');
    field.addToPage(pdf.getPage(0), { x: 10, y: 120, width: 160, height: 25 });
    return pdf.save({ useObjectStreams: false });
}

test('QPDF decrypts AES-256 with a known Unicode password and never echoes it on failure', async () => {
    const engine = await require('../vendor/qpdf/qpdf.js')();
    engine.FS.writeFile('/plain', await fixture());
    const password = ' 密碼-ü %= ';
    assert.equal(engine.callMain(['--encrypt', password, 'owner', '256', '--', '/plain', '/locked']), 0);
    const bytes = engine.FS.readFile('/locked');
    const failure = await runWorker('unlock', bytes, { password: 'wrong-secret' });
    assert.equal(failure.at(-1).code, 'err_pdf_password');
    assert.doesNotMatch(JSON.stringify(failure), /wrong-secret/);
    assert.equal((await runWorker('compress', bytes)).at(-1).code, 'err_pdf_locked');
    const messages = await runWorker('unlock', bytes, { password });
    assert.equal(messages.at(-1).type, 'done');
    assert.ok(messages.some(m => m.type === 'progress' && m.percent === 100));
    const doc = await PDFDocument.load(await messages.at(-1).blob.arrayBuffer());
    assert.equal(doc.isEncrypted, false);
    assert.equal(doc.getForm().getTextField('test').getText(), 'intact');
});

test('lossless compression keeps form values and page text, rotation adds to existing angles', async () => {
    const bytes = await fixture();
    const result = (await runWorker('compress', bytes)).at(-1);
    assert.equal(result.type, 'done');
    assert.ok(result.blob.size < bytes.length);
    const compressed = new Uint8Array(await result.blob.arrayBuffer());
    const doc = await PDFDocument.load(compressed);
    assert.equal(doc.getForm().getTextField('test').getText(), 'intact');
    for (const page of doc.getPages()) {
        const streams = page.node.Contents();
        const stream = streams.lookup(0);
        assert.match(inflateSync(stream.getContents()).toString(), /<53656172636861626C65/i);
    }
    const repeat = (await runWorker('compress', compressed)).at(-1);
    assert.ok(repeat.unchanged || repeat.blob.size < compressed.length);
    const rotated = (await runWorker('rotate', bytes, { angle: 180 })).at(-1);
    const output = await PDFDocument.load(await rotated.blob.arrayBuffer());
    assert.deepEqual(output.getPages().map(page => page.getRotation().angle), [180, 270, 90]);
});

test('a failed range read releases the PDF.js reader and rejects a pending preview', async t => {
    let range, destroyed = 0;
    globalThis.window = { pdfjsLib: {
        PDFDataRangeTransport: class {},
        getDocument(options) {
            range = options.range;
            return { promise: new Promise(() => {}), async destroy() { destroyed++; } };
        }
    } };
    t.after(() => { delete globalThis.window; });
    const task = await openPdf({
        size: 12 * 1024 * 1024,
        slice(begin) {
            if (begin) throw new Error('File is no longer readable');
            return new Blob([new Uint8Array(1024 * 1024)]);
        }
    });
    const rejected = assert.rejects(task.promise, /no longer readable/);
    await range.requestDataRange(1024 * 1024, 2 * 1024 * 1024);
    await rejected;
    await task.destroy();
    assert.equal(destroyed, 1);
});

test('QPDF preserves binary stream data across output chunks and rejects malformed input', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage();
    const bytes = new Uint8Array(2 * 1024 * 1024 + 23);
    let state = 123;
    for (let i = 0; i < bytes.length; i++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        bytes[i] = state >>> 24;
    }
    page.node.set(PDFName.of('TestData'), doc.context.register(doc.context.stream(bytes)));
    const result = (await runWorker('organize', await doc.save(), { pages: [1] })).at(-1);
    assert.equal(result.type, 'done');
    assert.ok(result.blob.size > 2 * 1024 * 1024);
    const output = await PDFDocument.load(await result.blob.arrayBuffer());
    const stream = output.getPage(0).node.lookup(PDFName.of('TestData'));
    const decoded = Buffer.from(stream.getContents());
    assert.ok(decoded.equals(bytes));
    const failure = (await runWorker('compress', new Uint8Array([0, 1, 2, 3]))).at(-1);
    assert.equal(failure.code, 'err_pdf_invalid');
    assert.equal(failure.blob, undefined);
});
