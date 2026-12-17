// Shared by organize and split. Re-ordering a card keeps its subscription.
// Only visible cards (plus a small scroll margin) hold canvas backing stores.
export function createThumbnails(pdf, selector, onError) {
    const visible = new Set();
    const pending = new Set();
    let current = null;
    let task = null;
    let closed = false;

    async function pump() {
        if (current) return;
        for (const card of pending) {
            pending.delete(card);
            current = card;
            let page, canvas;
            try {
                page = await pdf.getPage(Number(card.dataset.page));
                if (!visible.has(card)) continue;
                const natural = page.getViewport({ scale: 1 });
                const viewport = page.getViewport({ scale: Math.min(300 / natural.width, 360 / natural.height) });
                canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.ceil(viewport.width));
                canvas.height = Math.max(1, Math.ceil(viewport.height));
                canvas.setAttribute('aria-hidden', 'true');
                task = page.render({ canvasContext: canvas.getContext('2d'), viewport });
                await task.promise;
                if (!visible.has(card)) continue;
                const container = card.querySelector(selector);
                container.firstElementChild?.classList.add('hidden');
                container.append(canvas);
                canvas = null;
            } catch (error) {
                if (visible.has(card)) {
                    if (error.name === 'RenderingCancelledException') pending.add(card);
                    else onError(card);
                }
            } finally {
                if (canvas) canvas.width = canvas.height = 0;
                current = task = null;
                page?.cleanup();
            }
        }
    }

    function show(card) {
        if (visible.has(card) || closed) return;
        visible.add(card);
        if (card !== current) pending.add(card);
        pump();
    }

    function hide(card) {
        visible.delete(card);
        pending.delete(card);
        if (card === current) task?.cancel();
        const container = card.querySelector(selector);
        const canvas = container.querySelector('canvas');
        if (canvas) {
            canvas.width = canvas.height = 0;
            canvas.remove();
            container.firstElementChild?.classList.remove('hidden');
        }
    }

    const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) {
            if (isIntersecting && target.isConnected) show(target);
            else hide(target);
        }
    }, { rootMargin: '250px' }) : null;
    return {
        observe(card) { if (observer) observer.observe(card); else show(card); },
        remove(card) { observer?.unobserve(card); hide(card); },
        destroy() {
            closed = true;
            observer?.disconnect();
            for (const card of visible) hide(card);
        }
    };
}
