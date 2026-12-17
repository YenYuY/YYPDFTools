// Worker-only output builders. Keep encoded pages as immutable Blob parts so
// finishing a document doesn't require another contiguous buffer of its size.
async function loadKernels() {
    const response = await fetch(new URL('./rust/pdf_kernels.wasm', import.meta.url));
    if (!response.ok) throw new TypeError('WASM unavailable');
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
    return instance.exports;
}

function scratch(kernel) {
    return new Uint8Array(kernel.memory.buffer, kernel.scratch(), kernel.capacity());
}

function zipLimit() {
    throw Object.assign(new RangeError('ZIP32 limit'), { code: 'err_pdf_zip_limit' });
}

// Store already-compressed images/PDFs verbatim. Only headers and the central
// directory live in JS. The UTF-8 flag keeps non-ASCII filenames portable.
export async function createZip(kernel = null) {
    kernel ??= await loadKernels();
    const block = scratch(kernel);
    const parts = [];
    const directory = [];
    let offset = 0;
    let directorySize = 0;
    return {
        async add(name, data) {
            const filename = new TextEncoder().encode(name);
            const size = data instanceof Blob ? data.size : data.byteLength;
            const next = offset + 30 + filename.length + size;
            directorySize += 46 + filename.length;
            if (filename.length > 65535 || directory.length >= 65534 ||
                next + directorySize + 22 >= 0xffffffff) zipLimit();
            let crc = 0;
            for (let pos = 0; pos < size; pos += block.length) {
                const end = Math.min(size, pos + block.length);
                const chunk = data instanceof Blob
                    ? new Uint8Array(await data.slice(pos, end).arrayBuffer())
                    : data.subarray(pos, end);
                block.set(chunk);
                crc = kernel.crc32(crc, chunk.length);
            }
            const local = new DataView(new ArrayBuffer(30));
            local.setUint32(0, 0x04034b50, true);
            local.setUint16(4, 20, true);
            local.setUint16(6, 0x0800, true);
            local.setUint16(12, 33, true); // 1980-01-01
            local.setUint32(14, crc, true);
            local.setUint32(18, size, true);
            local.setUint32(22, size, true);
            local.setUint16(26, filename.length, true);
            const central = new DataView(new ArrayBuffer(46));
            central.setUint32(0, 0x02014b50, true);
            central.setUint16(4, 20, true);
            new Uint8Array(central.buffer, 6, 26).set(new Uint8Array(local.buffer, 4));
            central.setUint32(42, offset, true);
            parts.push(new Blob([local, filename, data]));
            directory.push(new Blob([central, filename]));
            offset = next;
        },
        finish() {
            const end = new DataView(new ArrayBuffer(22));
            end.setUint32(0, 0x06054b50, true);
            end.setUint16(8, directory.length, true);
            end.setUint16(10, directory.length, true);
            end.setUint32(12, directorySize, true);
            end.setUint32(16, offset, true);
            return new Blob([...parts, ...directory, end], { type: 'application/zip' });
        }
    };
}

async function deflateRgb(pixels, kernel) {
    const block = scratch(kernel);
    let pos = 0;
    const rgb = new ReadableStream({
        pull(controller) {
            if (pos === pixels.length) return controller.close();
            const chunk = pixels.subarray(pos, pos + block.length);
            block.set(chunk);
            const length = kernel.pack_rgb(chunk.length);
            if (!length) throw new Error('Expected opaque canvas pixels');
            controller.enqueue(block.slice(0, length));
            pos += chunk.length;
        }
    });
    return new Response(rgb.pipeThrough(new CompressionStream('deflate'))).blob();
}

// A deliberately narrow image-only writer. It never takes PDF syntax from the
// source file. In particular a redacted export cannot copy source text or forms.
export async function createImagePdf(lossless, kernel = null) {
    if (lossless) kernel ??= await loadKernels();
    const parts = [];
    const offsets = [0];
    const kids = [];
    let length = 0;
    function append(part) {
        // All strings in the writer are ASCII.
        parts.push(part);
        length += typeof part === 'string' ? part.length : part.size;
        if (length >= 1e10) throw new RangeError('PDF xref offset limit');
    }
    function object(body) {
        const id = offsets.length;
        offsets.push(length);
        append(`${id} 0 obj\n${body}\nendobj\n`);
        return id;
    }
    append('%PDF-1.5\n');
    append(new Blob([new Uint8Array([37, 226, 227, 207, 211, 10])]));
    object('<< /Type /Catalog /Pages 2 0 R >>');
    offsets.push(0); // Object 2 is written after we know the page list.
    return {
        async add({ width, height, pixelWidth, pixelHeight, blob, pixels }) {
            if (![width, height].every(n => Number.isFinite(n) && n >= 0.0001 && n < 1e9) ||
                ![pixelWidth, pixelHeight].every(n => Number.isSafeInteger(n) && n > 0)) {
                throw new Error('Invalid page dimensions');
            }
            if (lossless) {
                if (pixels?.length !== pixelWidth * pixelHeight * 4) throw new Error('Incomplete image');
                blob = await deflateRgb(pixels, kernel);
            } else if (blob?.type !== 'image/jpeg' || !blob.size) throw new Error('Expected JPEG');
            const image = offsets.length;
            offsets.push(length);
            append(`${image} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} ` +
                `/BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /${lossless ? 'FlateDecode' : 'DCTDecode'} ` +
                `/Length ${blob.size} >>\nstream\n`);
            append(blob);
            append('\nendstream\nendobj\n');
            const w = width.toFixed(5), h = height.toFixed(5);
            const draw = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q\n`;
            const content = object(`<< /Length ${draw.length} >>\nstream\n${draw}endstream`);
            const page = object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] ` +
                `/Resources << /XObject << /Im0 ${image} 0 R >> >> /Contents ${content} 0 R >>`);
            kids.push(`${page} 0 R`);
        },
        finish() {
            if (!kids.length) throw new Error('Empty PDF');
            offsets[2] = length;
            append(`2 0 obj\n<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>\nendobj\n`);
            const start = length;
            append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
            for (const offset of offsets.slice(1)) append(`${String(offset).padStart(10, '0')} 00000 n \n`);
            append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
            return new Blob(parts, { type: 'application/pdf' });
        }
    };
}
