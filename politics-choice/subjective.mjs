import {createLayout} from './subjective-text.mjs?v=5';
import {exportImageBackup, isImageBackup, loadImages, mergeImages, readImageBackup, removeImage, updateImageNote} from './original-excerpts.mjs?v=1';

const $ = id => document.getElementById(id);
const body = $('body');
const tabs = $('readerModes');
const readers = {
  objective: {id: 'objective', name: '客观题', firstId: '1', backup: 'politics-objective-2027', storage: 'politics-objective-text-v1', source: './objective-markdown.json?v=1'},
  subjective: {id: 'subjective', name: '主观题', firstId: '34', backup: 'politics-subjective-2027', storage: 'politics-subjective-pdf-text-v1', source: './subjective-markdown.json?v=3'}
};
const initialReader = document.documentElement.dataset.reader === 'objective' ? readers.objective : readers.subjective;
const requestedReader = () => tabs && location.hash === '#subjective' ? readers.subjective : initialReader;
const readerData = new Map();
let reader = initialReader;
const emptyState = () => ({excerpts: [], bookmarks: [], positions: {}, document: reader.firstId, order: 'original', allPosition: null});
let state = emptyState();
let documents = new Map();
let current, layout, toastTimer, positionTimer;
let reading = true;
let originalExcerpts = [];
let imageURLs = [];
let excerptLines, excerptTextRequest;

function toast(message, undo) {
  clearTimeout(toastTimer);
  const status = $('toast');
  status.textContent = message;
  if (undo) {
    const button = document.createElement('button');
    button.textContent = '撤销';
    button.onclick = undo;
    status.append(button);
  }
  status.hidden = false;
  toastTimer = setTimeout(() => status.hidden = true, undo ? 12000 : 3000);
}

function save(next = state) {
  try {
    localStorage.setItem(reader.storage, JSON.stringify(next));
    state = next;
    return true;
  } catch {
    toast('浏览器未能保存，请检查存储空间或导出已有备份。');
    return false;
  }
}

function updateCount() {
  $('count').textContent = state.excerpts.length + (reader === readers.objective ? originalExcerpts.length : 0);
  $('bookmarkCount').textContent = state.bookmarks.length;
}

function clearNoteImages() {
  for (const url of imageURLs) URL.revokeObjectURL(url);
  imageURLs = [];
}

async function refreshOriginalExcerpts() {
  try {
    originalExcerpts = await loadImages();
    if (reader === readers.objective) {
      updateCount();
      if (!reading && originalExcerpts.length && !excerptLines) {
        excerptTextRequest ??= fetch('./objective-excerpt-lines.json?v=1')
          .then(response => {
            if (!response.ok) throw new Error('Transcription unavailable');
            return response.json();
          })
          .then(lines => { excerptLines = lines; })
          .catch(() => { excerptTextRequest = undefined; });
        await excerptTextRequest;
      }
      if (reader === readers.objective && !reading) renderNotes();
    }
  } catch {
    if (reader === readers.objective) toast('无法读取原图摘录，请重试。');
  }
}

async function changeOriginalExcerpts(change, message, undo) {
  try {
    await change();
    await refreshOriginalExcerpts();
    if (reader === readers.objective && message) toast(message, undo);
  } catch {
    if (reader === readers.objective) toast('无法保存原图摘录，请重试。');
  }
}

function renderText() {
  layout?.highlight(state.excerpts);
  updateCount();
}

function selectionRanges() {
  const selection = window.getSelection();
  if (!current || !reading || !selection?.rangeCount || selection.isCollapsed) return [];
  const range = selection.getRangeAt(0);
  if (!body.contains(range.startContainer) || !body.contains(range.endContainer)) return [];
  return layout.selectedRanges(range);
}

function labelFor(documentId, start) {
  const doc = documents.get(documentId);
  const headings = doc.text.slice(0, start).match(/^考点[^\n]+/gm);
  return headings?.at(-1) || doc.name;
}

const hasText = (documentId, start, end) => end > start && documents.get(documentId).text.slice(start, end).trim() !== '';
const excerptId = (documentId, start, end) => `${documentId}-${start}-${end}`;
function applyRange(before, {document: documentId, start, end}) {
  const overlapping = before.filter(item => item.document === documentId && item.start < end && item.end > start).sort((a, b) => a.start - b.start);
  const gaps = [];
  let cursor = start;
  for (const item of overlapping) {
    if (hasText(documentId, cursor, item.start)) gaps.push([cursor, item.start]);
    cursor = Math.max(cursor, item.end);
  }
  if (hasText(documentId, cursor, end)) gaps.push([cursor, end]);
  const create = (a, b, prior = {}) => ({
    id: excerptId(documentId, a, b), document: documentId, start: a, end: b,
    note: prior.note ?? '', created: prior.created ?? Date.now()
  });
  let next;
  if (gaps.length) {
    next = [...before, ...gaps.map(([a, b]) => create(a, b))];
  } else {
    next = before.filter(item => !overlapping.includes(item));
    for (const item of overlapping) {
      if (hasText(documentId, item.start, start)) next.push(create(item.start, start, item));
      if (hasText(documentId, end, item.end)) next.push(create(end, item.end, item));
    }
  }
  return {excerpts: next, added: gaps.length > 0};
}

function toggleSelection(ranges = selectionRanges()) {
  if (!ranges.length) return toast('请先框选正文。');
  const before = state.excerpts;
  let excerpts = before;
  let added = false;
  for (const range of ranges) {
    const result = applyRange(excerpts, range);
    excerpts = result.excerpts;
    added ||= result.added;
  }
  if (!save({...state, excerpts})) return;
  window.getSelection().removeAllRanges();
  renderText();
  toast(added ? '已收录选中文字' : '已取消选中文字的摘录', () => restoreExcerpts(before));
}

function restoreExcerpts(excerpts) {
  if (!save({...state, excerpts})) return;
  renderText();
  if (!reading) renderNotes();
  toast('已撤销');
}

function originalTranscript(item) {
  const rows = excerptLines?.[item.page - 1]?.slice(item.first, item.last + 1);
  if (rows?.length !== item.last - item.first + 1) return null;
  const transcript = document.createElement('div');
  transcript.className = 'excerpt-transcript';
  let paragraph;
  for (const [kind, parts] of rows) {
    if (!paragraph || kind !== 'continue' || paragraph.tagName !== 'P') {
      const tag = {heading: 'h3', subheading: 'h4'}[kind] ?? 'p';
      paragraph = transcript.appendChild(document.createElement(tag));
    }
    for (const [color, text] of parts) {
      if (color === 'black') paragraph.append(text);
      else {
        const strong = document.createElement('strong');
        strong.className = color === 'blue' ? 'blue choice-answer' : 'source-ref';
        strong.textContent = text;
        paragraph.append(strong);
      }
    }
  }
  return transcript;
}

function renderNotes() {
  const list = $('notebook');
  clearNoteImages();
  list.replaceChildren();
  const entries = reader === readers.objective ? [...state.excerpts, ...originalExcerpts] : state.excerpts;
  if (!entries.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = '积累本为空。回到原文框选文字，按 R 收录。';
    list.append(empty);
    return;
  }
  for (const item of [...entries].sort((a, b) => b.created - a.created || (a.start ?? 0) - (b.start ?? 0))) {
    const original = item.blob instanceof Blob;
    const card = document.createElement('article');
    card.className = 'excerpt';
    const actions = document.createElement('div');
    actions.className = 'actions';
    const label = document.createElement('span');
    label.textContent = original
      ? '选择题押题宝典'
      : `${documents.get(item.document).name} · ${labelFor(item.document, item.start)}`;
    const back = document.createElement(original ? 'a' : 'button');
    back.textContent = '回到原文';
    if (original) {
      back.className = 'link';
      back.href = `./objective-pdf.html?page=${item.page}`;
      back.target = '_blank';
      back.rel = 'noopener';
    } else {
      back.onclick = () => openDocument(item.document, item.start);
    }
    const remove = document.createElement('button');
    remove.textContent = '移出积累本';
    remove.onclick = () => {
      if (original) {
        return changeOriginalExcerpts(
          () => removeImage(item.id), '已移出积累本',
          () => changeOriginalExcerpts(() => mergeImages([item]), '已撤销')
        );
      }
      const before = state.excerpts;
      if (!save({...state, excerpts: before.filter(entry => entry.id !== item.id)})) return;
      updateCount();
      renderNotes();
      toast('已移出积累本', () => restoreExcerpts(before));
    };
    actions.append(label, back, remove);
    const clip = document.createElement('div');
    clip.className = 'clip';
    if (original) {
      const image = document.createElement('img');
      image.alt = '客观题原图摘录';
      image.loading = 'lazy';
      image.src = URL.createObjectURL(item.blob);
      imageURLs.push(image.src);
      const zoom = document.createElement('a');
      zoom.href = image.src;
      zoom.target = '_blank';
      zoom.rel = 'noopener';
      zoom.title = '打开原图';
      zoom.append(image);
      const transcript = originalTranscript(item);
      if (transcript) {
        const source = document.createElement('details');
        source.className = 'excerpt-source';
        const summary = document.createElement('summary');
        summary.textContent = '核对原图';
        source.append(summary, zoom);
        clip.append(transcript, source);
      } else {
        clip.append(zoom);
      }
    } else {
      const mark = document.createElement('mark');
      mark.textContent = documents.get(item.document).text.slice(item.start, item.end);
      clip.append(mark);
    }
    const note = document.createElement('input');
    note.placeholder = '自己的备注（可选）';
    note.setAttribute('aria-label', '摘录备注');
    note.value = item.note || '';
    note.onchange = () => {
      if (original) {
        updateImageNote(item.id, note.value)
          .then(() => { item.note = note.value; })
          .catch(() => { if (reader === readers.objective) toast('无法保存备注，请重试。'); });
      } else {
        save({...state, excerpts: state.excerpts.map(entry => entry.id === item.id ? {...entry, note: note.value} : entry)});
      }
    };
    card.append(actions, clip, note);
    list.append(card);
  }
}

function anchor() {
  return document.querySelector('header').getBoundingClientRect().bottom + 14;
}

function readingPosition() {
  return layout?.at(anchor()) ?? {document: current.id, offset: 0};
}

function jumpToOffset(offset, id = current.id) {
  if (!layout.jump(id, offset, anchor())) window.scrollTo(0, 0);
}

function rememberPosition() {
  clearTimeout(positionTimer);
  if (!reading || !current) return;
  const position = readingPosition();
  if (state.order === 'all-frequency') {
    if (state.allPosition?.document !== position.document || state.allPosition.offset !== position.offset) {
      save({...state, allPosition: position});
    }
  } else if (position.offset !== state.positions[current.id] || state.document !== current.id) {
    save({...state, document: current.id, positions: {...state.positions, [current.id]: position.offset}});
  }
}

function showReading(on) {
  reading = on;
  $('reading').hidden = !on;
  $('notebook').hidden = on;
  $('noteTools').hidden = on;
  $('subjects').hidden = !on;
  $('order').hidden = !on;
  $('resume').hidden = !on;
  $('addBookmark').hidden = !on;
  $('bookTab').classList.toggle('active', on);
  $('notesTab').classList.toggle('active', !on);
  $('bookTab').setAttribute('aria-pressed', String(on));
  $('notesTab').setAttribute('aria-pressed', String(!on));
}

function openDocument(id, offset, order = state.order) {
  if (!documents.has(id)) return;
  if (current && (current.id !== id || state.order !== order)) rememberPosition();
  current = documents.get(id);
  showReading(true);
  $('subjects').value = id;
  $('order').value = order;
  $('title').hidden = true;
  if (state.document !== id || state.order !== order) save({...state, document: id, order});
  layout.show(id, order);
  renderText();
  if (offset !== undefined) jumpToOffset(offset, id);
  else if (order === 'all-frequency' && state.allPosition) jumpToOffset(state.allPosition.offset, state.allPosition.document);
  else if (order !== 'all-frequency' && state.positions[id] !== undefined) jumpToOffset(state.positions[id], id);
  else window.scrollTo(0, 0);
}

function renderBookmarks() {
  const list = $('bookmarkList');
  list.replaceChildren();
  updateCount();
  if (!state.bookmarks.length) list.textContent = '暂无书签。';
  for (const bookmark of state.bookmarks) {
    const row = document.createElement('div');
    row.className = 'bookmark-row';
    const name = document.createElement('input');
    name.value = bookmark.label;
    name.setAttribute('aria-label', '书签名称');
    name.onchange = () => save({...state, bookmarks: state.bookmarks.map(item => item.id === bookmark.id ? {...item, label: name.value.trim() || bookmark.label} : item)});
    const go = document.createElement('button');
    go.textContent = '跳转';
    go.onclick = () => { $('bookmarkDialog').close(); openDocument(bookmark.document, bookmark.offset); };
    const remove = document.createElement('button');
    remove.textContent = '删除';
    remove.onclick = () => {
      const before = state.bookmarks;
      if (!save({...state, bookmarks: before.filter(item => item.id !== bookmark.id)})) return;
      renderBookmarks();
      toast('已删除书签', () => { if (save({...state, bookmarks: before})) { renderBookmarks(); toast('已撤销'); } });
    };
    row.append(name, go, remove);
    list.append(row);
  }
}

function validOffset(id, value) {
  return documents.has(id) && Number.isInteger(value) && value >= 0 && value <= documents.get(id).text.length;
}

function validate(data) {
  if (!data || !Array.isArray(data.excerpts) || !Array.isArray(data.bookmarks)) throw new Error('Invalid backup');
  const excerpts = data.excerpts.map(item => {
    if (!validOffset(item.document, item.start) || !validOffset(item.document, item.end) || !hasText(item.document, item.start, item.end) || typeof item.note !== 'string') throw new Error('Invalid excerpt');
    const {document, start, end, note} = item;
    return {id: excerptId(document, start, end), document, start, end, note, created: Number.isFinite(item.created) ? item.created : Date.now()};
  });
  const bookmarks = data.bookmarks.map(item => {
    const {id, document, offset, label} = item;
    if (typeof id !== 'string' || typeof label !== 'string' || !validOffset(document, offset)) throw new Error('Invalid bookmark');
    return {id, document, offset, label};
  });
  const positions = Object.fromEntries(Object.entries(data.positions || {}).filter(([id, value]) => validOffset(id, value)));
  const order = ['original', 'subject-frequency', 'all-frequency'].includes(data.order) ? data.order : 'original';
  const allPosition = data.allPosition && validOffset(data.allPosition.document, data.allPosition.offset) ? data.allPosition : null;
  return {excerpts, bookmarks, positions, order, allPosition, document: documents.has(data.document) ? data.document : reader.firstId};
}

$('toggleSelection').onmousedown = event => event.preventDefault();
$('toggleSelection').onclick = () => toggleSelection();
document.addEventListener('keydown', event => {
  if (event.key.toLowerCase() !== 'r' || event.repeat || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.target.closest?.('input, textarea, select, [contenteditable]')) return;
  const ranges = selectionRanges();
  if (ranges.length) {
    event.preventDefault();
    toggleSelection(ranges);
  }
});
$('bookTab').onclick = () => { if (current && !reading) openDocument(current.id); };
$('notesTab').onclick = () => {
  rememberPosition();
  showReading(false);
  renderNotes();
  window.scrollTo(0, 0);
  if (reader === readers.objective) refreshOriginalExcerpts();
};
$('subjects').onchange = event => openDocument(event.target.value, undefined, state.order === 'all-frequency' ? 'subject-frequency' : state.order);
$('order').onchange = event => {
  if (!current) return;
  openDocument(current.id, undefined, event.target.value);
  window.scrollTo(0, 0);
};
$('resume').onclick = () => {
  if (!current) return;
  const position = state.order === 'all-frequency' ? state.allPosition : {document: current.id, offset: state.positions[current.id] ?? 0};
  if (position) jumpToOffset(position.offset, position.document);
};
$('addBookmark').onclick = () => {
  if (!current) return;
  const position = readingPosition();
  if (state.bookmarks.some(item => item.document === position.document && item.offset === position.offset)) return toast('当前位置已有书签');
  const doc = documents.get(position.document);
  const bookmark = {id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`, ...position, label: `${doc.name} · ${labelFor(doc.id, position.offset)}`};
  if (save({...state, bookmarks: [...state.bookmarks, bookmark]})) { updateCount(); toast('已添加当前位置书签'); }
};
$('openBookmarks').onclick = () => { renderBookmarks(); $('bookmarkDialog').showModal(); };
$('closeBookmarks').onclick = () => $('bookmarkDialog').close();
$('print').onclick = () => window.print();
$('export').onclick = async () => {
  const source = reader;
  const data = {version: 1, book: source.backup, ...state};
  try {
    if (source === readers.objective) data.original = await exportImageBackup();
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], {type: 'application/json'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = `政治${source.name}积累本备份.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    if (reader === source) toast('无法导出备份，请重试。');
  }
};
$('import').onclick = () => $('importFile').click();
$('importFile').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  const importReader = reader;
  try {
    const objective = importReader === readers.objective;
    if (file.size > (objective ? 180000000 : 5000000)) throw new Error('Backup too large');
    const data = JSON.parse(await file.text());
    if (reader !== importReader) return;
    if (objective && isImageBackup(data)) {
      const images = await readImageBackup(data);
      await mergeImages(images);
      await refreshOriginalExcerpts();
      if (reader === importReader) toast(`已合并导入 ${images.length} 条原图摘录`);
      return;
    }
    if (data.version !== 1 || data.book !== reader.backup) throw new Error('Wrong backup type');
    const imported = validate(data);
    if (objective && data.original) {
      await mergeImages(await readImageBackup(data.original));
      await refreshOriginalExcerpts();
      if (reader !== importReader) return;
    }
    const merge = (a, b) => [...new Map([...a, ...b].map(item => [item.id, item])).values()];
    if (save({...state, excerpts: merge(state.excerpts, imported.excerpts), bookmarks: merge(state.bookmarks, imported.bookmarks), positions: {...state.positions, ...imported.positions}})) {
      renderText(); renderNotes(); toast('已合并导入积累与书签');
    }
  } catch {
    if (reader === importReader) toast(importReader === readers.objective
      ? '导入失败，请选择客观题原图版或文本版的 JSON 备份。'
      : '导入失败，请选择主观题积累本导出的备份。');
  } finally {
    event.target.value = '';
  }
};
window.addEventListener('scroll', () => {
  clearTimeout(positionTimer);
  if (reading) positionTimer = setTimeout(rememberPosition, 180);
}, {passive: true});
window.addEventListener('pagehide', rememberPosition);
try { history.scrollRestoration = 'manual'; } catch {}

async function switchReader() {
  const next = requestedReader();
  if (next === reader && current) return;
  try {
    if (!readerData.has(next)) {
      readerData.set(next, fetch(next.source).then(response => {
        if (!response.ok) throw new Error('Text unavailable');
        return response.json();
      }));
    }
    const data = await readerData.get(next);
    if (next !== requestedReader() || (next === reader && current)) return;
    rememberPosition();
    window.getSelection()?.removeAllRanges();
    clearTimeout(toastTimer);
    $('toast').hidden = true;
    if ($('bookmarkDialog').open) $('bookmarkDialog').close();
    clearNoteImages();
    $('notebook').replaceChildren();
    reader = next;
    current = null;
    documents = new Map(data.map(doc => [doc.id, doc]));
    layout = createLayout(body, documents);
    state = emptyState();
    try {
      const raw = localStorage.getItem(reader.storage);
      if (raw) state = validate(JSON.parse(raw));
    } catch {
      toast('已有记录未能读取。');
    }
    document.documentElement.dataset.reader = reader.id;
    document.title = `政治宝典 · ${reader.name}`;
    $('notebook').setAttribute('aria-label', `${reader.name}积累本`);
    for (const tab of tabs?.querySelectorAll('a') ?? []) {
      if (tab.hash === '#' + reader.id) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    $('subjects').replaceChildren(...data.map(doc => new Option(reader.id === 'objective' ? doc.name : `${doc.name} · 第 ${doc.id} 题`, doc.id)));
    openDocument(state.document);
    if (reader === readers.objective) refreshOriginalExcerpts();
  } catch {
    readerData.delete(next);
    if (next !== requestedReader()) return;
    const message = `${next.name}载入失败，请重试。`;
    if (current) toast(message);
    else $('title').textContent = message;
  }
}

window.addEventListener('hashchange', switchReader);
tabs?.addEventListener('click', event => {
  if (event.target.closest('a')?.hash === location.hash) switchReader();
});
await switchReader();
if (current && new URLSearchParams(location.search).get('view') === 'notes') $('notesTab').click();
