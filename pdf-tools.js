import { openPdf, runPdfJob, pdfError } from './pdf-jobs.js';
import { chooseRedactionRasterSize } from './pdf-redaction-core.js';

const byId = id => document.getElementById(id);
const { t, notify, safeBaseName } = window.YYYTools;
const mode = byId('compress-mode');
const password = byId('pass-unlock');

function updateMode() {
    const raster = mode.value === 'raster';
    byId('compress-preserve-note').classList.toggle('hidden', raster);
    byId('compress-raster-options').classList.toggle('hidden', !raster);
    byId('compress-quality').disabled = !raster;
}
mode.addEventListener('change', updateMode);
updateMode();

// PDF.js renders with browser fonts on the document thread. Its own parser
// worker and our output worker each have just one outstanding page request.
async function rasterize(file, images, options) {
    const { signal } = options;
    const format = images ? byId('fmt-img').value : 'jpeg';
    const quality = images ? 0.8 : Number(byId('compress-quality').value);
    const task = await openPdf(file);
    let render;
    let rejectOpen;
    const cancelled = new Promise((_, reject) => { rejectOpen = reject; });
    const cancel = () => {
        rejectOpen(signal.reason);
        render?.cancel();
        task.destroy().catch(() => {});
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
        const opening = Promise.race([task.promise, cancelled]);
        if (signal.aborted) cancel();
        const pdf = await opening;
        signal.throwIfAborted();
        return await runPdfJob({ kind: images ? 'images' : 'raster', count: pdf.numPages }, {
            ...options,
            async getPage(number) {
                const page = await pdf.getPage(number);
                const canvas = document.createElement('canvas');
                try {
                    const viewport = page.getViewport({ scale: 1 });
                    const width = viewport.width * (page.userUnit || 1);
                    const height = viewport.height * (page.userUnit || 1);
                    const size = chooseRedactionRasterSize(width, height, images ? 2 : 1.5);
                    canvas.width = size.width;
                    canvas.height = size.height;
                    render = page.render({
                        canvasContext: canvas.getContext('2d', { alpha: false }), viewport,
                        transform: [size.width / viewport.width, 0, 0, size.height / viewport.height, 0, 0],
                        background: 'white'
                    });
                    await render.promise;
                    const blob = await window.canvasToBlob(canvas, 'image/' + format, quality);
                    const name = `page_${number}.${format === 'jpeg' ? 'jpg' : 'png'}`;
                    return { blob, name, pixelWidth: size.width, pixelHeight: size.height, width, height };
                } finally {
                    render = null;
                    canvas.width = canvas.height = 0;
                    page.cleanup();
                }
            }
        });
    } finally {
        signal.removeEventListener('abort', cancel);
        if (!task.destroyed) await task.destroy().catch(() => {});
    }
}

function bindTool(id, label, failure, fields) {
    const input = byId('file-' + id);
    const button = byId('do-' + id);
    const status = byId('prog-' + id);
    const cancel = byId('cancel-' + id);
    let file, controller;
    input.addEventListener('change', () => {
        if (!input.files[0] || controller) return;
        file = input.files[0];
        const name = byId('name-' + id);
        name.textContent = file.name;
        name.dataset.dynamicText = 'true';
        byId('ctrl-' + id)?.classList.remove('hidden');
        if (id === 'unlock') password.value = '';
        input.value = '';
    });
    cancel.addEventListener('click', () => controller?.abort());
    button.addEventListener('click', async () => {
        if (controller) return;
        if (!file) return notify(t('err_select_file'));
        if (id === 'unlock' && !password.value) return notify(t('err_enter_password'));
        controller = new AbortController();
        const options = {
            signal: controller.signal,
            progress: percent => { status.textContent = t('processing') + ' ' + Math.round(percent) + '%'; }
        };
        window.setBusy(button, true);
        button.dataset.dynamicText = 'true';
        for (const field of [input, ...fields]) field.disabled = true;
        status.textContent = t('processing');
        status.classList.remove('hidden');
        cancel.classList.remove('hidden');
        try {
            let result, filename;
            if (id === 'img') {
                result = await rasterize(file, true, options);
                filename = file.name + '_images.zip';
            } else if (id === 'unlock') {
                result = await runPdfJob({ kind: 'unlock', file, password: password.value }, options);
                password.value = '';
                filename = `unlocked_${safeBaseName(file, 'pdf')}.pdf`;
            } else {
                result = mode.value === 'raster' ? await rasterize(file, false, options)
                    : await runPdfJob({ kind: 'compress', file }, options);
                filename = 'compressed_' + file.name;
            }
            if (result.unchanged) return notify(t('compress_unchanged'), 'success');
            window.saveAs(result.blob, filename);
            const message = id === 'compress' ? t('compress_size', {
                before: file.size.toLocaleString(), after: result.blob.size.toLocaleString()
            }) : t('status_done');
            notify(result.warning ? t('pdf_warning') : message, result.warning ? 'error' : 'success');
        } catch (error) {
            if (controller.signal.aborted) {
                if (id === 'unlock') password.value = '';
                return;
            }
            if (error.code === 'err_pdf_password') notify(t('err_password_incorrect'));
            else notify(t(failure, { message: pdfError(error) }));
        } finally {
            controller = null;
            for (const field of [input, ...fields]) field.disabled = false;
            if (id === 'compress') updateMode();
            delete button.dataset.dynamicText;
            window.setBusy(button, false, label);
            status.classList.add('hidden');
            cancel.classList.add('hidden');
        }
    });
}

bindTool('img', 'btn_convert', 'err_convert_failed', [byId('fmt-img')]);
bindTool('compress', 'btn_compress_dl', 'err_compress_failed', [mode, byId('compress-quality')]);
bindTool('unlock', 'btn_unlock', 'err_unlock_failed', [password, byId('toggle-pass-unlock')]);

async function imageFileToCanvas(file) {
    if (window.createImageBitmap) {
        try {
            const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
            const canvas = document.createElement('canvas');
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
            try { canvas.getContext('2d').drawImage(bitmap, 0, 0); }
            finally { bitmap.close(); }
            return canvas;
        } catch (error) {
            // Fall back to HTMLImageElement decoding below.
        }
    }

    const image = await new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            URL.revokeObjectURL(url);
            resolve(img);
        };
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error(t('err_img_decode_failed')));
        };
        img.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext('2d').drawImage(image, 0, 0);
    return canvas;
}

// 2. 圖片 轉 PDF
let img2pdfFiles = [];
document.getElementById('file-img2pdf').addEventListener('change', e => {
    if(e.target.files.length > 0){
        img2pdfFiles = Array.from(e.target.files);
        e.target.value = '';
        const list = document.getElementById('list-img2pdf');
        list.innerHTML = '';
        img2pdfFiles.forEach(f => {
            const li = document.createElement('li');
            li.textContent = f.name;
            list.appendChild(li);
        });
        document.getElementById('ctrl-img2pdf').classList.remove('hidden');
    }
});
document.getElementById('do-img2pdf').addEventListener('click', async () => {
    if(img2pdfFiles.length === 0) return;
    const btn = document.getElementById('do-img2pdf');
    const prog = document.getElementById('prog-img2pdf');
    window.setBusy(btn, true);
    prog.classList.remove('hidden');

    try {
        const files = img2pdfFiles.filter(file => ['image/jpeg', 'image/png'].includes(file.type));
        if (!files.length) throw new Error(t('err_img_decode_failed'));
        const { blob } = await runPdfJob({ kind: 'imagePdf', count: files.length }, {
            async getPage(number) {
                const file = files[number - 1];
                const canvas = await imageFileToCanvas(file);
                try {
                    return { blob: await window.canvasToBlob(canvas, file.type, 0.95) };
                } finally { canvas.width = canvas.height = 0; }
            },
            progress: percent => {
                prog.textContent = t('processing_count', { current: Math.round(percent * files.length / 100), total: files.length });
            }
        });
        window.saveAs(blob, 'images_combined.pdf');
        notify(t('status_done'), 'success');

    } catch(e){ window.showError('err_img2pdf_failed', { message: pdfError(e) }); }
    finally { window.setBusy(btn, false, 'btn_img2pdf_dl'); prog.classList.add('hidden'); }
});

// 3. PDF 合併 (含拖曳排序)
let mergeFiles = [];
const mergeContainer = document.getElementById('merge-container');
const listMerge = document.getElementById('list-merge');

document.getElementById('file-merge').addEventListener('change', e => {
    if(e.target.files.length) {
        mergeFiles.push(...e.target.files);
        e.target.value = '';
        renderMergeList();
    }
});

function renderMergeList() {
    if (mergeFiles.length > 0) mergeContainer.classList.remove('hidden');
    else mergeContainer.classList.add('hidden');

    listMerge.innerHTML = '';
    mergeFiles.forEach((file, index) => {
        const li = document.createElement('li');
        li.className = 'flex justify-between items-center bg-gray-50 dark:bg-gray-700 p-3 rounded border dark:border-gray-600 cursor-move select-none transition-colors';
        li.draggable = true;
        li.dataset.index = index;

        const itemWrap = document.createElement('div');
        itemWrap.className = 'flex items-center gap-2 overflow-hidden';

        const dragHandle = document.createElement('span');
        dragHandle.className = 'text-gray-400 dark:text-gray-500';
        dragHandle.textContent = '☰';

        const name = document.createElement('span');
        name.className = 'truncate text-sm font-medium text-gray-700 dark:text-gray-200';
        name.textContent = `${index + 1}. ${file.name}`;

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'text-red-500 hover:text-red-700 dark:hover:text-red-400 font-bold px-2';
        removeBtn.textContent = '✕';
        removeBtn.addEventListener('click', () => window.removeMerge(index));

        itemWrap.appendChild(dragHandle);
        itemWrap.appendChild(name);
        li.appendChild(itemWrap);
        li.appendChild(removeBtn);

        li.addEventListener('dragstart', handleDragStart);
        li.addEventListener('dragend', handleDragEnd);
        li.addEventListener('dragover', handleDragOver);
        li.addEventListener('drop', handleDrop);
        li.addEventListener('dragenter', handleDragEnter);
        li.addEventListener('dragleave', handleDragLeave);

        listMerge.appendChild(li);
    });
}

window.removeMerge = (i) => {
    mergeFiles.splice(i, 1);
    renderMergeList();
};

let dragSrcIndex = null;
function handleDragStart(e) {
    this.classList.add('dragging');
    dragSrcIndex = Number(this.dataset.index);
    e.dataTransfer.effectAllowed = 'move';
}
function handleDragEnd() {
    this.classList.remove('dragging');
    dragSrcIndex = null;
}
function handleDragOver(e) {
    if (e.preventDefault) e.preventDefault();
    return false;
}
function handleDragEnter(e) { this.classList.add('drag-over'); }
function handleDragLeave(e) { this.classList.remove('drag-over'); }
function handleDrop(e) {
    e.stopPropagation();
    this.classList.remove('drag-over');
    const dragTargetIndex = Number(this.dataset.index);
    if (dragSrcIndex !== null && dragSrcIndex !== dragTargetIndex) {
        const item = mergeFiles[dragSrcIndex];
        mergeFiles.splice(dragSrcIndex, 1);
        mergeFiles.splice(dragTargetIndex, 0, item);
        renderMergeList();
    }
    return false;
}

document.getElementById('do-merge').addEventListener('click', async () => {
    if(mergeFiles.length < 2) return window.showError('err_select_at_least_two_pdfs');
    const btn = document.getElementById('do-merge');
    window.setBusy(btn, true);
    try {
        const { blob, warning } = await runPdfJob({ kind: 'merge', files: mergeFiles.slice() });
        window.saveAs(blob, 'merged.pdf');
        notify(t(warning ? 'pdf_warning' : 'status_done'), warning ? 'error' : 'success');
    } catch(e) { window.showError('err_merge_failed', { message: pdfError(e) }); }
    finally { window.setBusy(btn, false, 'btn_merge_dl'); }
});
