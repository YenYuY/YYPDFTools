import { openPdf, runPdfJob, pdfError } from './pdf-jobs.js';
import { createThumbnails } from './pdf-thumbnails.js';
import {
    chunkPageRanges,
    firstUnassignedPage,
    validateSplitRanges
} from './pdf-split-core.js';

const fileInput = document.getElementById('file-split');
const splitName = document.getElementById('name-split');
const splitPageCount = document.getElementById('split-page-count');
const splitCtrl = document.getElementById('ctrl-split');
const splitStartInput = document.getElementById('split-start');
const splitEndInput = document.getElementById('split-end');
const splitAfterInput = document.getElementById('split-after');
const splitTwoOptions = document.getElementById('split-two-options');
const splitPageOptions = document.getElementById('split-page-options');
const splitSimplePanel = document.getElementById('split-simple-panel');
const splitAdvancedPanel = document.getElementById('split-advanced-panel');
const splitRangeList = document.getElementById('split-range-list');
const splitRangeSummary = document.getElementById('split-range-summary');
const splitPreviewGrid = document.getElementById('split-preview-grid');
const splitPreviewProgress = document.getElementById('split-preview-progress');
const splitButton = document.getElementById('do-split');

let splitFile = null;
let loadingTask = null;
let splitRanges = [];
let previewDocument = null;
let thumbnails = null;
let previewGeneration = 0;

function translate(key, params = {}) {
    return window.YYYTools?.t?.(key, params) || key;
}

function reportError(key, params = {}) {
    window.YYYTools?.notify?.(translate(key, params), 'error');
}

function safeName(file, fallback = 'split') {
    return window.YYYTools?.safeBaseName?.(file, fallback) || fallback;
}

function currentWorkflow() {
    return document.querySelector('input[name="split-workflow"]:checked')?.value || 'simple';
}

function currentSimpleMode() {
    return document.querySelector('input[name="split-mode"]:checked')?.value || 'two';
}

function totalPages() {
    return previewDocument?.numPages || 0;
}

function formatPageList(pages) {
    if (!pages.length) return '';
    const groups = [];
    let start = pages[0];
    let end = pages[0];
    for (let index = 1; index <= pages.length; index += 1) {
        const page = pages[index];
        if (page === end + 1) {
            end = page;
            continue;
        }
        groups.push(start === end ? String(start) : `${start}-${end}`);
        start = page;
        end = page;
    }
    return groups.join(', ');
}

function validationMessage(validation) {
    const number = (validation.rangeIndex ?? 0) + 1;
    if (validation.error === 'missing') return translate('err_split_ranges_missing');
    if (validation.error === 'invalid_number') return translate('err_split_range_invalid', { number });
    if (validation.error === 'out_of_bounds') {
        return translate('err_split_range_bounds', { number, totalPages: totalPages() });
    }
    if (validation.error === 'reversed') return translate('err_split_range_reversed', { number });
    if (validation.error === 'overlap') return translate('err_split_range_overlap', { page: validation.page });
    return translate('err_invalid_page_number');
}

function updateRangeSummary() {
    if (!previewDocument) {
        splitRangeSummary.textContent = '';
        delete splitRangeSummary.dataset.state;
        return;
    }

    const validation = validateSplitRanges(splitRanges, totalPages());
    if (!validation.valid) {
        splitRangeSummary.textContent = validationMessage(validation);
        splitRangeSummary.dataset.state = 'error';
        return;
    }

    let summary = translate('split_summary', { count: validation.ranges.length });
    if (validation.unassignedPages.length) {
        summary += translate('split_summary_omitted', { pages: formatPageList(validation.unassignedPages) });
    }
    splitRangeSummary.textContent = summary;
    splitRangeSummary.dataset.state = 'valid';
}

function rangeForPage(pageNumber) {
    for (let index = 0; index < splitRanges.length; index += 1) {
        const start = Number(splitRanges[index].start);
        const end = Number(splitRanges[index].end);
        if (Number.isInteger(start) && Number.isInteger(end) && pageNumber >= start && pageNumber <= end) {
            return index;
        }
    }
    return null;
}

function updatePreviewAssignments() {
    splitPreviewGrid.querySelectorAll('.split-preview-card').forEach(card => {
        const pageNumber = Number(card.dataset.page);
        const rangeIndex = rangeForPage(pageNumber);
        const badge = card.querySelector('.split-preview-output');
        badge.textContent = rangeIndex === null
            ? ''
            : translate('split_output_badge', { number: rangeIndex + 1 });
        card.setAttribute('aria-label', rangeIndex === null
            ? translate('split_page_label', { page: pageNumber })
            : `${translate('split_page_label', { page: pageNumber })}, ${badge.textContent}`);
        const pageLabel = card.querySelector('.split-preview-page');
        if (pageLabel) pageLabel.textContent = translate('split_page_label', { page: pageNumber });
    });
}

function renderRangeRows() {
    splitRangeList.replaceChildren();
    const pageCount = Math.max(1, totalPages());

    splitRanges.forEach((range, index) => {
        const row = document.createElement('div');
        row.className = 'split-range-row';
        row.setAttribute('role', 'listitem');

        const name = document.createElement('span');
        name.className = 'split-range-name';
        name.textContent = translate('split_output_file', { number: index + 1 });

        const createField = (key, value, property) => {
            const field = document.createElement('div');
            field.className = 'split-range-field';
            const inputId = `split-range-${property}-${index}`;
            const label = document.createElement('label');
            label.htmlFor = inputId;
            label.textContent = translate(key);
            const input = document.createElement('input');
            input.type = 'number';
            input.id = inputId;
            input.min = '1';
            input.max = String(pageCount);
            input.value = value;
            input.inputMode = 'numeric';
            input.addEventListener('input', () => {
                splitRanges[index][property] = input.value;
                updateRangeSummary();
                updatePreviewAssignments();
            });
            field.append(label, input);
            return field;
        };

        const separator = document.createElement('span');
        separator.className = 'split-range-separator';
        separator.setAttribute('aria-hidden', 'true');
        separator.textContent = '–';

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'split-remove-range';
        remove.textContent = '×';
        remove.setAttribute('aria-label', translate('split_remove_range', { number: index + 1 }));
        remove.addEventListener('click', () => {
            splitRanges.splice(index, 1);
            refreshRangeUI();
        });

        row.append(
            name,
            createField('lbl_start_page', range.start, 'start'),
            separator,
            createField('lbl_end_page', range.end, 'end'),
            remove
        );
        splitRangeList.appendChild(row);
    });
}

function refreshRangeUI() {
    renderRangeRows();
    updateRangeSummary();
    updatePreviewAssignments();
}

function updateSimpleMode() {
    const mode = currentSimpleMode();
    splitTwoOptions.classList.toggle('hidden', mode !== 'two');
    splitPageOptions.classList.toggle('hidden', mode !== 'pages');
}

function renderPreview() {
    if (!previewDocument || thumbnails) return;
    thumbnails = createThumbnails(previewDocument, '.split-preview-canvas-wrap', card => {
        card.querySelector('.split-preview-canvas-wrap').textContent = translate('organize_thumbnail_error');
    });
    const fragment = document.createDocumentFragment();
    for (let number = 1; number <= totalPages(); number++) {
        const card = document.createElement('div');
        card.className = 'split-preview-card';
        card.dataset.page = String(number);
        card.setAttribute('role', 'group');
        card.innerHTML = '<div class="split-preview-canvas-wrap"></div>' +
            '<div class="split-preview-meta"><span class="split-preview-page"></span>' +
            '<span class="split-preview-output"></span></div>';
        fragment.append(card);
        thumbnails.observe(card);
    }
    splitPreviewGrid.append(fragment);
    updatePreviewAssignments();
    splitPreviewProgress.textContent = translate('split_page_count', { count: totalPages() });
}

function updateWorkflow() {
    const advanced = currentWorkflow() === 'advanced';
    splitSimplePanel.classList.toggle('hidden', advanced);
    splitAdvancedPanel.classList.toggle('hidden', !advanced);
    if (advanced) renderPreview();
}

function resetSplitState() {
    previewGeneration += 1;
    thumbnails?.destroy();
    thumbnails = null;
    loadingTask?.destroy().catch(() => {});
    loadingTask = null;
    splitFile = null;
    splitRanges = [];
    previewDocument = null;
    splitName.textContent = '';
    splitPageCount.textContent = '';
    splitRangeList.replaceChildren();
    splitRangeSummary.textContent = '';
    splitPreviewGrid.replaceChildren();
    splitPreviewProgress.textContent = '';
    splitCtrl.classList.add('hidden');
    splitAfterInput.value = 1;
    splitAfterInput.max = 1;
    splitStartInput.value = 1;
    splitEndInput.value = 1;
    splitStartInput.max = 1;
    splitEndInput.max = 1;
}

async function exportRanges(outputs, zipName) {
    const { blob } = await runPdfJob({ kind: 'split', file: splitFile, outputs }, {
        progress: percent => { splitButton.textContent = translate('processing') + ' ' + percent + '%'; }
    });
    window.saveAs(blob, outputs.length === 1 ? outputs[0].name : zipName);
    window.notify(translate('status_done'), 'success');
}

async function runSimpleSplit() {
    const pageCount = totalPages();
    const baseName = safeName(splitFile);

    if (currentSimpleMode() === 'two') {
        if (pageCount < 2) return reportError('err_split_requires_two_pages');
        const splitAfter = Number(splitAfterInput.value);
        const lastSplitPage = pageCount - 1;
        if (!Number.isInteger(splitAfter)) return reportError('err_invalid_page_number');
        if (splitAfter < 1 || splitAfter > lastSplitPage) {
            return reportError('err_split_after_range', { lastSplitPage });
        }

        return exportRanges([
            { name: `${baseName}_part_1_pages_1-${splitAfter}.pdf`, start: 1, end: splitAfter },
            { name: `${baseName}_part_2_pages_${splitAfter + 1}-${pageCount}.pdf`, start: splitAfter + 1, end: pageCount }
        ], `${baseName}_split_two_parts.zip`);
    }

    const start = Number(splitStartInput.value);
    const end = Number(splitEndInput.value);
    if (!Number.isInteger(start) || !Number.isInteger(end)) return reportError('err_invalid_page_number');
    if (start < 1 || end < 1 || start > pageCount || end > pageCount) {
        return reportError('err_page_range', { totalPages: pageCount });
    }
    if (start > end) return reportError('err_start_greater_than_end');

    const outputs = [];
    for (let number = start; number <= end; number++) {
        outputs.push({ name: `${baseName}_page_${number}.pdf`, start: number, end: number });
    }
    return exportRanges(outputs, `${baseName}_pages_${start}-${end}.zip`);
}

async function runAdvancedSplit() {
    const validation = validateSplitRanges(splitRanges, totalPages());
    if (!validation.valid) return window.notify(validationMessage(validation), 'error');
    const baseName = safeName(splitFile);
    const outputs = validation.ranges.map(({ start, end }, index) => ({
        name: `${baseName}_part_${index + 1}_pages_${start}-${end}.pdf`, start, end
    }));
    return exportRanges(outputs, `${baseName}_custom_split.zip`);
}

document.querySelectorAll('input[name="split-mode"]').forEach(input => {
    input.addEventListener('change', updateSimpleMode);
});

document.querySelectorAll('input[name="split-workflow"]').forEach(input => {
    input.addEventListener('change', updateWorkflow);
});

document.getElementById('split-add-range').addEventListener('click', () => {
    const page = firstUnassignedPage(splitRanges, totalPages());
    if (page === null) return reportError('err_split_no_unassigned_page');
    splitRanges.push({ start: page, end: page });
    refreshRangeUI();
    splitRangeList.lastElementChild?.querySelector('input')?.focus();
});

document.getElementById('split-pair-ranges').addEventListener('click', () => {
    splitRanges = chunkPageRanges(totalPages(), 2);
    refreshRangeUI();
});

fileInput.addEventListener('change', async event => {
    const nextFile = event.target.files[0];
    if (!nextFile) return;

    resetSplitState();
    const generation = previewGeneration;
    event.target.value = '';
    try {
        const task = await openPdf(nextFile);
        if (generation !== previewGeneration) {
            task.promise.catch(() => {});
            return task.destroy().catch(() => {});
        }
        loadingTask = task;
        const pdf = await task.promise;
        if (generation !== previewGeneration) return;
        const pageCount = pdf.numPages;
        if (!pageCount) throw new Error(translate('err_pdf_invalid'));
        splitFile = nextFile;
        previewDocument = pdf;
        splitRanges = [{ start: 1, end: 1 }];
        splitName.textContent = nextFile.name;
        splitPageCount.textContent = translate('split_page_count', { count: pageCount });
        splitAfterInput.value = Math.max(1, Math.floor(pageCount / 2));
        splitAfterInput.max = Math.max(1, pageCount - 1);
        splitStartInput.value = 1;
        splitEndInput.value = pageCount;
        splitStartInput.max = pageCount;
        splitEndInput.max = pageCount;
        splitCtrl.classList.remove('hidden');
        refreshRangeUI();
        updateWorkflow();
    } catch (error) {
        if (generation !== previewGeneration) return;
        resetSplitState();
        reportError('err_split_failed', { message: pdfError(error) });
    }
});

splitButton.addEventListener('click', async () => {
    if (!splitFile || !previewDocument || splitButton.disabled) return;
    fileInput.disabled = true;
    window.setBusy(splitButton, true);
    try {
        if (currentWorkflow() === 'advanced') await runAdvancedSplit();
        else await runSimpleSplit();
    } catch (error) {
        reportError('err_split_failed', { message: pdfError(error) });
    } finally {
        fileInput.disabled = false;
        window.setBusy(splitButton, false, 'btn_split_dl');
    }
});

window.addEventListener('yyy:languagechange', () => {
    if (previewDocument) splitPageCount.textContent = translate('split_page_count', { count: totalPages() });
    refreshRangeUI();
    if (thumbnails) splitPreviewProgress.textContent = translate('split_page_count', { count: totalPages() });
});

updateSimpleMode();
updateWorkflow();
