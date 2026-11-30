export function attachLineDrag(root, button, hint, lineAt, apply) {
  if (!button) return () => {};
  const previewName = 'line-drag-preview';
  const customHighlight = globalThis.CSS?.highlights && typeof Highlight === 'function';
  let enabled = false, drag, frame;

  function preview(range) {
    if (customHighlight) {
      if (range) CSS.highlights.set(previewName, new Highlight(range));
      else CSS.highlights.delete(previewName);
    } else {
      const selection = window.getSelection();
      selection.removeAllRanges();
      if (range) selection.addRange(range);
    }
  }

  function cancel() {
    if (!drag) return;
    const {id} = drag;
    drag = null;
    cancelAnimationFrame(frame);
    if (root.hasPointerCapture(id)) root.releasePointerCapture(id);
    preview(null);
  }

  function bounds() {
    return [Math.max(2, button.closest('header').getBoundingClientRect().bottom + 2), innerHeight - 2];
  }

  function update() {
    const [top, bottom] = bounds();
    const y = Math.max(top, Math.min(drag.y, bottom));
    const end = lineAt(y);
    if (!end) return;
    const [first, last] = drag.start.compareBoundaryPoints(Range.START_TO_START, end) <= 0
      ? [drag.start, end] : [end, drag.start];
    const range = document.createRange();
    range.setStart(first.startContainer, first.startOffset);
    range.setEnd(last.endContainer, last.endOffset);
    drag.range = range;
    preview(range);
  }

  function track() {
    if (!drag) return;
    const [top, bottom] = bounds();
    const edge = 44;
    const above = Math.min(edge, Math.max(0, top + edge - drag.y));
    const below = Math.min(edge, Math.max(0, drag.y - bottom + edge));
    if (above || below) window.scrollBy(0, (below - above) * 0.55);
    if (drag.lastScroll !== scrollY || drag.lastY !== drag.y) {
      drag.lastScroll = scrollY;
      drag.lastY = drag.y;
      update();
    }
    frame = requestAnimationFrame(track);
  }

  button.addEventListener('click', () => {
    cancel();
    enabled = !enabled;
    button.classList.toggle('active', enabled);
    button.setAttribute('aria-pressed', String(enabled));
    root.classList.toggle('line-drag', enabled);
    if (hint) hint.hidden = !enabled;
  });

  root.addEventListener('pointerdown', event => {
    if (!enabled || drag || !event.isPrimary || event.button !== 0 || event.target.closest('a,button,input')) return;
    const start = lineAt(event.clientY);
    if (!start) return;
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    root.setPointerCapture(event.pointerId);
    drag = {id: event.pointerId, y: event.clientY, start, range: start, lastY: event.clientY, lastScroll: scrollY};
    preview(start);
    frame = requestAnimationFrame(track);
  });
  root.addEventListener('pointermove', event => {
    if (drag?.id === event.pointerId) drag.y = event.clientY;
  });
  root.addEventListener('pointerup', event => {
    if (drag?.id !== event.pointerId) return;
    drag.y = event.clientY;
    update();
    const {range} = drag;
    cancel();
    apply(range);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    root.addEventListener(type, event => {
      if (drag?.id === event.pointerId) cancel();
    });
  }
  window.addEventListener('blur', cancel);
  document.addEventListener('keydown', event => {
    if (drag && event.key === 'Escape') cancel();
  });
  return cancel;
}
