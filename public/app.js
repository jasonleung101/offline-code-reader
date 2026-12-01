import { applyEndingHint, buildCsv, canConfirmSerial, canCopySerial, chooseCandidates, isValidSerial, matchesSerialFormat, normalizeEndingHint, normalizeSerial } from './serial.js';
import { snapshotSelectedImages } from './photo-files.js';
import { ambiguousPair, ambiguousSymbols, chooseUniqueCandidates, compareCandidates, glyphResolutionNeedsReview, locatorCrops, sameSerialRow } from './recognition.js';

export const APP_VERSION = '0.5.0';

const OCR_START_TIMEOUT_MS = 30000;
const SERIAL_WHITELIST = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const LOCATOR_MODEL_LANGUAGE = 'eng';
const SERIAL_MODEL_LANGUAGE = 'serial_k2';
const state = {
  items: [], locatorWorkerPromise: null, serialWorkerPromise: null, endingHint: '', scanning: false,
};

const dom = {
  photoInput: document.querySelector('#photo-input'),
  endingHint: document.querySelector('#ending-hint'),
  serialFormat: document.querySelector('#serial-format'),
  startScan: document.querySelector('#start-scan-button'),
  status: document.querySelector('#connection-status'),
  version: document.querySelector('#app-version'),
  progressSection: document.querySelector('#progress-section'),
  progressText: document.querySelector('#progress-text'),
  progressCount: document.querySelector('#progress-count'),
  progressBar: document.querySelector('#progress-bar'),
  progressTrack: document.querySelector('.progress-track'),
  resultsTitle: document.querySelector('#results-title'),
  emptyState: document.querySelector('#empty-state'),
  list: document.querySelector('#results-list'),
  copy: document.querySelector('#copy-button'),
  export: document.querySelector('#export-button'),
  clear: document.querySelector('#clear-button'),
};

function getItem(id) {
  return state.items.find((item) => item.id === id);
}

function setProgress(text, percent = 0, count = '') {
  dom.progressSection.hidden = false;
  dom.progressText.textContent = text;
  dom.progressCount.textContent = count;
  dom.progressBar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  dom.progressTrack.setAttribute('aria-valuenow', String(Math.round(percent)));
}

function clearProgress() {
  dom.progressSection.hidden = true;
  dom.progressText.textContent = '';
}

function exportRows() {
  return state.items.flatMap((item) => {
    const seen = new Set();
    return item.codes.flatMap((entry, index) => {
      if (!canCopySerial(entry) || seen.has(entry.code)) return [];
      seen.add(entry.code);
      return [{ file: item.file, index: index + 1, ...entry }];
    });
  });
}

function photoStatusLabel(item) {
  if (item.status === 'staged') return 'Ready to scan';
  if (item.status === 'processing') return 'Reading';
  if (item.status === 'error') return 'Could not read';
  const found = foundRowCount(item);
  return `${found} code${found === 1 ? '' : 's'} found`;
}

function entryLabel(entry) {
  const agreement = entry.agreement === entry.passes ? `all ${entry.passes}` : `${entry.agreement}/${entry.passes}`;
  if (entry.status === 'ready') return `Confirmed by ${agreement} crop passes · average confidence ${entry.confidence}%`;
  if (entry.status === 'verified') return 'Confirmed by you';
  if (entry.formatMismatch) return 'This read conflicts with the expected letter and digit positions.';
  if (entry.ambiguityNeedsReview) return 'A 2/Z or 4/A recheck did not confirm the read. Please check the crop.';
  if (entry.code) return `Found in ${agreement} pass${entry.passes === 1 ? '' : 'es'} (${entry.confidence}% confidence). Please check it.`;
  return 'Enter the printed code.';
}

function render() {
  const hasItems = state.items.length > 0;
  dom.resultsTitle.textContent = hasItems ? `${state.items.length} photo${state.items.length === 1 ? '' : 's'} in this batch` : 'No photos yet';
  dom.emptyState.hidden = hasItems;
  updateResultControls();
  dom.clear.disabled = !hasItems || state.scanning;
  dom.endingHint.disabled = state.scanning;
  dom.serialFormat.disabled = state.scanning;
  dom.startScan.disabled = state.scanning || !state.items.some((item) => item.status === 'staged');
  dom.list.replaceChildren(...state.items.map(renderItem));
}

function updateResultControls() {
  const hasRows = exportRows().length > 0;
  dom.copy.disabled = !hasRows;
  dom.export.disabled = !hasRows;
}

function foundRowCount(item) {
  return item.codes.filter((entry) => isValidSerial(entry.code)).length;
}

function updateCountMessage(item, message) {
  const found = foundRowCount(item);
  message.hidden = !item.expectedCount || found === item.expectedCount;
  message.textContent = message.hidden ? '' : `Expected ${item.expectedCount} codes. Found ${found} rows with a full read. Check the photo for missing or extra rows.`;
}

function renderEntry(item, entry) {
  const entryRow = document.createElement('li');
  entryRow.className = 'code-entry';

  const input = document.createElement('input');
  input.className = 'code-input';
  input.type = 'text';
  input.inputMode = 'text';
  input.maxLength = 16;
  input.autocapitalize = 'characters';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.disabled = state.scanning;
  input.value = entry.code;
  input.placeholder = '16-CHARACTER CODE';
  input.setAttribute('aria-label', `Serial code ${item.codes.indexOf(entry) + 1} for ${item.file.name}`);
  input.setAttribute('aria-invalid', String(entry.code.length > 0 && !isValidSerial(entry.code)));
  input.addEventListener('input', () => {
    const position = normalizeSerial(input.value.slice(0, input.selectionStart)).length;
    entry.code = normalizeSerial(input.value);
    entry.status = isValidSerial(entry.code) ? 'verified' : 'review';
    const updated = renderEntry(item, entry);
    entryRow.replaceWith(updated);
    const updatedInput = updated.querySelector('input');
    updatedInput.focus();
    updatedInput.setSelectionRange(position, position);
    updateResultControls();
    const photoRow = updated.closest('.result-item');
    photoRow.querySelector('.status').textContent = photoStatusLabel(item);
    updateCountMessage(item, photoRow.querySelector('.count-message'));
  });

  const preview = entry.cropUrl ? document.createElement('img') : null;
  if (preview) {
    preview.className = 'serial-crop';
    preview.src = entry.cropUrl;
    preview.alt = `High-resolution serial crop for ${item.file.name}`;
  }

  const detail = document.createElement('div');
  detail.className = 'result-detail';
  detail.textContent = entryLabel(entry);

  const actions = document.createElement('div');
  actions.className = 'result-actions';

  if (canConfirmSerial(entry)) {
    const confirm = document.createElement('button');
    confirm.type = 'button';
    confirm.className = 'primary-button';
    confirm.textContent = 'Confirm code';
    confirm.disabled = state.scanning;
    confirm.addEventListener('click', () => {
      entry.status = 'verified';
      render();
    });
    actions.append(confirm);
  }

  if (canCopySerial(entry)) {
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'secondary-button';
    copy.textContent = 'Copy code';
    copy.addEventListener('click', () => copyText(entry.code, copy, 'Copy code'));
    actions.append(copy);
  }

  if (preview) entryRow.append(preview);
  entryRow.append(input, detail, actions);
  return entryRow;
}

function renderItem(item) {
  const row = document.createElement('li');
  row.className = 'result-item';
  row.dataset.id = item.id;

  const image = document.createElement('img');
  image.className = 'thumbnail';
  image.src = item.previewUrl;
  image.alt = `Photo: ${item.file.name}`;
  row.append(image);

  const main = document.createElement('div');
  main.className = 'result-main';
  const top = document.createElement('div');
  top.className = 'result-topline';
  const name = document.createElement('div');
  name.className = 'filename';
  name.textContent = item.file.name;
  name.title = item.file.name;
  const status = document.createElement('span');
  status.className = `status ${item.status === 'error' ? 'error' : item.status === 'staged' ? 'review' : 'ready'}`;
  status.textContent = photoStatusLabel(item);
  top.append(name, status);

  main.append(top);

  const countField = document.createElement('label');
  countField.className = 'expected-count';
  countField.textContent = 'Expected codes (optional)';
  const countInput = document.createElement('input');
  countInput.type = 'number';
  countInput.min = '1';
  countInput.step = '1';
  countInput.setAttribute('aria-label', `Expected codes for ${item.file.name} (optional)`);
  countInput.value = item.expectedCount ?? '';
  countInput.disabled = state.scanning;
  countField.append(countInput);
  const countMessage = document.createElement('p');
  countMessage.className = 'result-detail count-message';
  countMessage.hidden = true;
  if (item.status === 'ok' || item.status === 'error') updateCountMessage(item, countMessage);
  countInput.addEventListener('input', () => {
    const count = countInput.valueAsNumber;
    countInput.setCustomValidity(countInput.value && !Number.isSafeInteger(count) ? 'Enter a whole code count.' : '');
    item.expectedCount = countInput.validity.valid && count > 0 ? count : null;
    if (item.status === 'ok' || item.status === 'error') updateCountMessage(item, countMessage);
  });
  main.append(countField, countMessage);

  if (item.status === 'error') {
    const detail = document.createElement('div');
    detail.className = 'result-detail';
    detail.textContent = item.error || 'Try a clearer photo or rescan.';
    main.append(detail);
  }

  if (item.codes.length > 0) {
    const codeList = document.createElement('ul');
    codeList.className = 'code-list';
    codeList.replaceChildren(...item.codes.map((entry) => renderEntry(item, entry)));
    main.append(codeList);
  }

  const actions = document.createElement('div');
  actions.className = 'result-actions';
  if (item.status === 'staged') {
    const orientation = document.createElement('span');
    orientation.className = 'result-detail';
    orientation.textContent = item.rotation ? `${item.rotation}° selected before scan` : 'Image orientation selected';
    const rotate = document.createElement('button');
    rotate.type = 'button';
    rotate.className = 'secondary-button';
    rotate.textContent = 'Rotate 90°';
    rotate.disabled = state.scanning;
    rotate.addEventListener('click', () => {
      item.rotation = ((item.rotation || 0) + 90) % 360;
      render();
    });
    actions.append(orientation, rotate);
  } else {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'secondary-button';
    retry.textContent = item.status === 'error' && !item.codes.length ? 'Retry scan' : 'Re-scan photo';
    retry.disabled = state.scanning;
    retry.addEventListener('click', () => runScan(() => processItem(item)));
    const manual = document.createElement('button');
    manual.type = 'button';
    manual.className = 'secondary-button';
    manual.textContent = 'Select code area';
    manual.disabled = state.scanning;
    manual.addEventListener('click', () => selectCodeArea(item));
    const changeOrientation = document.createElement('button');
    changeOrientation.type = 'button';
    changeOrientation.className = 'secondary-button';
    changeOrientation.textContent = 'Change orientation';
    changeOrientation.disabled = state.scanning;
    changeOrientation.addEventListener('click', () => {
      revokeCodePreviews(item);
      item.codes = [];
      item.status = 'staged';
      render();
    });
    actions.append(retry, changeOrientation, manual);
  }
  main.append(actions);

  row.append(main);
  return row;
}

function imageFromFile(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This image could not be opened.')); };
    image.src = url;
  });
}

function drawOriented(image, rotation) {
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  const canvas = document.createElement('canvas');
  const sideways = rotation === 90 || rotation === 270;
  canvas.width = sideways ? sourceHeight : sourceWidth;
  canvas.height = sideways ? sourceWidth : sourceHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (rotation === 90) {
    context.translate(canvas.width, 0);
    context.rotate(Math.PI / 2);
  } else if (rotation === 180) {
    context.translate(canvas.width, canvas.height);
    context.rotate(Math.PI);
  } else if (rotation === 270) {
    context.translate(0, canvas.height);
    context.rotate(-Math.PI / 2);
  }
  context.drawImage(image, 0, 0, sourceWidth, sourceHeight);
  return canvas;
}

function cloneCanvas(canvas) {
  const clone = document.createElement('canvas');
  clone.width = canvas.width;
  clone.height = canvas.height;
  clone.getContext('2d', { willReadFrequently: true }).drawImage(canvas, 0, 0);
  return clone;
}

function cropCanvas(source, crop) {
  const canvas = document.createElement('canvas');
  canvas.width = crop.width;
  canvas.height = crop.height;
  canvas.getContext('2d', { willReadFrequently: true })
    .drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
  return canvas;
}

function buildVariants(source) {
  const grayscale = cloneCanvas(source);
  const context = grayscale.getContext('2d', { willReadFrequently: true });
  const pixels = context.getImageData(0, 0, grayscale.width, grayscale.height);
  for (let index = 0; index < pixels.data.length; index += 4) {
    const brightness = Math.round((pixels.data[index] * 0.299) + (pixels.data[index + 1] * 0.587) + (pixels.data[index + 2] * 0.114));
    pixels.data[index] = brightness;
    pixels.data[index + 1] = brightness;
    pixels.data[index + 2] = brightness;
  }
  context.putImageData(pixels, 0, 0);
  return [source, grayscale];
}

function withTimeout(promise, timeoutMs, message) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = window.setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => window.clearTimeout(timeoutId));
}

async function getWorker(workerPromiseKey, language, initialPsm) {
  if (!state[workerPromiseKey]) {
    const workerStartup = window.Tesseract.createWorker(language, 1, {
      workerPath: './vendor/tesseract/worker.min.js',
      corePath: './vendor/tesseract-core',
      langPath: './vendor/lang-data',
      cacheMethod: 'none',
      workerBlobURL: false,
      logger: ({ progress }) => {
        const percent = Math.round((progress || 0) * 100);
        setProgress('Reading serial codes locally…', percent);
      },
    }).then(async (worker) => {
      await worker.setParameters({
        tessedit_char_whitelist: SERIAL_WHITELIST,
        preserve_interword_spaces: '0',
        user_defined_dpi: '300',
        tessedit_pageseg_mode: initialPsm,
      });
      return worker;
    });
    state[workerPromiseKey] = withTimeout(
      workerStartup,
      OCR_START_TIMEOUT_MS,
      `OCR startup timed out after ${Math.round(OCR_START_TIMEOUT_MS / 1000)} seconds. Reload the app and try again.`,
    ).catch((error) => {
      state[workerPromiseKey] = null;
      throw new Error(`Offline OCR could not start: ${error.message || error}`);
    });
  }
  return state[workerPromiseKey];
}

function getLocatorWorker() {
  return getWorker('locatorWorkerPromise', LOCATOR_MODEL_LANGUAGE, '11');
}

function getSerialWorker() {
  return getWorker('serialWorkerPromise', SERIAL_MODEL_LANGUAGE, '13');
}

async function scanPass(worker, canvas, recovery = false) {
  await worker.setParameters({
    tessedit_char_whitelist: SERIAL_WHITELIST,
    tessedit_pageseg_mode: '11',
    thresholding_method: recovery ? '2' : '0',
  });
  const result = await worker.recognize(canvas, {}, { text: true, blocks: true });
  return result.data.lines ?? [];
}

async function scanSerialCrop(worker, canvas, singleLine = false) {
  await worker.setParameters({
    tessedit_char_whitelist: SERIAL_WHITELIST,
    tessedit_pageseg_mode: singleLine ? '7' : '13',
  });
  const result = await worker.recognize(canvas, {}, { text: true, blocks: true });
  const code = normalizeSerial(result.data.text);
  if (!isValidSerial(code)) return [];
  const line = result.data.lines?.find((entry) => normalizeSerial(entry.text) === code);
  return [{ text: code, confidence: Math.round(result.data.confidence), glyphs: line ? ambiguousSymbols(line) : [] }];
}

function glyphCrop(source, glyph) {
  const glyphWidth = glyph.bbox.x1 - glyph.bbox.x0;
  const glyphHeight = glyph.bbox.y1 - glyph.bbox.y0;
  const padding = Math.max(2, Math.round(Math.min(glyphWidth, glyphHeight) * 0.15));
  const x = Math.max(0, Math.floor(glyph.bbox.x0 - padding));
  const y = Math.max(0, Math.floor(glyph.bbox.y0 - padding));
  const x1 = Math.min(source.width, Math.ceil(glyph.bbox.x1 + padding));
  const y1 = Math.min(source.height, Math.ceil(glyph.bbox.y1 + padding));
  return { x, y, width: x1 - x, height: y1 - y };
}

async function scanGlyph(worker, canvas, pair) {
  await worker.setParameters({
    tessedit_char_whitelist: pair,
    tessedit_pageseg_mode: '10',
    thresholding_method: '0',
  });
  const result = await worker.recognize(canvas, {}, { text: true });
  const value = normalizeSerial(result.data.text);
  return value.length === 1 && pair.includes(value) ? value : '';
}

async function resolveAmbiguousGlyph(worker, source, glyph) {
  const glyphCanvas = cropCanvas(source, glyphCrop(source, glyph));
  const variants = buildVariants(glyphCanvas);
  try {
    const pair = ambiguousPair(glyph.value);
    const original = await scanGlyph(worker, variants[0], pair);
    const grayscale = await scanGlyph(worker, variants[1], pair);
    return { index: glyph.index, value: original === grayscale ? original : '' };
  } finally {
    for (const variant of variants) {
      variant.width = 1;
      variant.height = 1;
    }
  }
}

function canvasObjectUrl(canvas) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob ? URL.createObjectURL(blob) : ''), 'image/jpeg', 0.92);
  });
}

function revokeCodePreviews(item) {
  for (const entry of item.codes) {
    if (entry.cropUrl) URL.revokeObjectURL(entry.cropUrl);
  }
}

async function readSerialRow(worker, photo, definition, options) {
  const crop = cropCanvas(photo, definition);
  const variants = buildVariants(crop);
  try {
    const { endingHint, format } = options;
    const applyHint = (pass) => pass.map((read) => ({ ...read, text: applyEndingHint(read.text, endingHint) }));
    const passes = [];
    for (const variant of variants) passes.push(applyHint(await scanSerialCrop(worker, variant)));
    // A different line segmentation can recover a format mismatch for review.
    if (format && !chooseCandidates(passes)
      .some((candidate) => candidate.trusted && matchesSerialFormat(candidate.code, format))) {
      passes.push(applyHint(await scanSerialCrop(worker, crop, true)));
    }

    const candidates = chooseCandidates(passes);
    const locatorCode = applyEndingHint(definition.locatorText, endingHint);
    if (isValidSerial(locatorCode)) {
      candidates.push({
        code: locatorCode, confidence: definition.locatorConfidence,
        agreement: 1, passes: passes.length, trusted: false,
      });
    }
    const ranked = chooseUniqueCandidates(candidates);
    const candidate = ranked.find(({ code }) => matchesSerialFormat(code, format)) ?? ranked[0];
    if (!candidate && !definition.manual) return null;

    const code = candidate?.code ?? '';
    const checks = new Map();
    const addChecks = (glyphs, source) => {
      for (const glyph of glyphs) {
        if (glyph.index >= code.length - endingHint.length) continue;
        const key = `${glyph.index}:${ambiguousPair(glyph.value)}`;
        if (!checks.has(key)) checks.set(key, { glyph, source });
      }
    };
    // Crop glyphs map directly to the chosen read. The locator can supply a
    // competing glyph at the same position when its full read is aligned.
    const matchingPass = passes.flat().find((read) => read.text === code && read.glyphs.length);
    if (matchingPass) addChecks(matchingPass.glyphs, crop);
    if (isValidSerial(locatorCode)) addChecks(definition.ambiguousGlyphs, photo);

    const resolutions = [];
    for (const { glyph, source } of checks.values()) {
      resolutions.push(await resolveAmbiguousGlyph(await getLocatorWorker(), source, glyph));
    }
    const unconfirmedGlyph = [...code.slice(0, code.length - endingHint.length)].some((value, index) =>
      ambiguousPair(value) && !checks.has(`${index}:${ambiguousPair(value)}`));
    const ambiguityNeedsReview = unconfirmedGlyph || glyphResolutionNeedsReview(code, resolutions, endingHint.length);
    const formatMismatch = Boolean(code) && !matchesSerialFormat(code, format);
    const trusted = candidate?.trusted && !ambiguityNeedsReview && !formatMismatch;
    return {
      ...candidate, code, ambiguityNeedsReview, formatMismatch,
      bounds: definition.bounds,
      trusted: Boolean(trusted),
      status: trusted ? 'ready' : 'review',
      cropUrl: trusted ? '' : await canvasObjectUrl(crop),
    };
  } finally {
    for (const variant of variants) {
      variant.width = 1;
      variant.height = 1;
    }
  }
}

async function scanPhotoRows(item, photo, recovery) {
  setProgress(recovery ? 'Looking for missed serial rows…' : 'Locating serial rows…');
  const locator = await getLocatorWorker();
  const crops = locatorCrops(await scanPass(locator, photo, recovery), photo.width, photo.height, recovery);
  const options = { endingHint: state.endingHint, format: dom.serialFormat.value.toUpperCase() };
  for (const [index, definition] of crops.entries()) {
    if (recovery && item.codes.some((entry) => entry.code && sameSerialRow(entry.bounds, definition.bounds))) continue;
    setProgress('Reading serial rows…', (index / crops.length) * 100, `${index + 1}/${crops.length}`);
    const entry = await readSerialRow(await getSerialWorker(), photo, definition, options);
    if (entry) storeSerialRow(item, entry);
  }
}

function storeSerialRow(item, entry) {
  const index = item.codes.findIndex((current) => sameSerialRow(current.bounds, entry.bounds));
  if (index === -1) {
    item.codes.push(entry);
  } else {
    const current = item.codes[index];
    if (current.status !== 'verified' && entry.code && (!current.code || compareCandidates(entry, current) < 0)) {
      if (current.cropUrl) URL.revokeObjectURL(current.cropUrl);
      item.codes[index] = entry;
    } else if (entry.cropUrl) {
      URL.revokeObjectURL(entry.cropUrl);
    }
  }
  item.codes.sort((left, right) => left.bounds.y0 - right.bounds.y0 || left.bounds.x0 - right.bounds.x0);
}

async function processItem(item) {
  item.status = 'processing';
  item.error = '';
  revokeCodePreviews(item);
  item.codes = [];
  render();
  let photo;
  try {
    photo = drawOriented(await imageFromFile(item.file), item.rotation);
    await scanPhotoRows(item, photo, false);
    const found = foundRowCount(item);
    if (!found || (item.expectedCount && found < item.expectedCount)) await scanPhotoRows(item, photo, true);
    item.status = item.codes.length ? 'ok' : 'error';
    if (!item.codes.length) item.error = 'No 16-character serial codes were detected in this photo.';
  } catch (error) {
    item.status = 'error';
    item.error = error.message || 'The image could not be processed.';
  } finally {
    if (photo) {
      photo.width = 1;
      photo.height = 1;
    }
  }
  render();
}

async function selectCodeArea(item) {
  const dialog = document.querySelector('#crop-dialog');
  if (dialog.open || state.scanning) return;
  const canvas = document.querySelector('#crop-preview');
  const scan = document.querySelector('#scan-crop');
  const fields = [...document.querySelectorAll('#crop-edges input')];
  const context = canvas.getContext('2d');
  const events = new AbortController();
  const { signal } = events;
  let start;
  let photo;
  scan.disabled = true;
  fields.forEach((field, index) => { field.value = index < 2 ? '0' : '100'; });
  dialog.returnValue = '';
  dialog.showModal();
  const readBounds = () => fields.map((field) => field.valueAsNumber);
  function drawSelection() {
    const [left, top, right, bottom] = readBounds();
    context.drawImage(photo, 0, 0, canvas.width, canvas.height);
    scan.disabled = fields.some((field) => !field.validity.valid)
      || !(right > left && bottom > top);
    if (scan.disabled) return;
    context.strokeStyle = '#006aff';
    context.lineWidth = 3;
    context.strokeRect(left * canvas.width / 100, top * canvas.height / 100,
      (right - left) * canvas.width / 100, (bottom - top) * canvas.height / 100);
  }
  function point(event) {
    const rect = canvas.getBoundingClientRect();
    const percent = (offset, size) => Math.round(Math.min(1000, Math.max(0, offset * 1000 / size))) / 10;
    return [percent(event.clientX - rect.left, rect.width), percent(event.clientY - rect.top, rect.height)];
  }
  function drag(event) {
    if (!start || !canvas.hasPointerCapture(event.pointerId)) return;
    const [x, y] = point(event);
    const edges = [Math.min(x, start[0]), Math.min(y, start[1]), Math.max(x, start[0]), Math.max(y, start[1])];
    fields.forEach((field, index) => { field.value = edges[index]; });
    drawSelection();
  }

  dialog.addEventListener('close', () => {
    events.abort();
    canvas.width = canvas.height = 1;
    if (dialog.returnValue === 'scan' && photo) {
      const [left, top, right, bottom] = readBounds();
      const x = Math.floor(left * photo.width / 100);
      const y = Math.floor(top * photo.height / 100);
      const x1 = Math.ceil(right * photo.width / 100);
      const y1 = Math.ceil(bottom * photo.height / 100);
      if (runScan(() => scanSelectedArea(item, photo, {
        x, y, width: x1 - x, height: y1 - y,
        bounds: { x0: x, y0: y, x1, y1 }, manual: true,
      }))) return;
    }
    if (photo) photo.width = photo.height = 1;
  }, { once: true });

  try {
    const image = await imageFromFile(item.file);
    if (signal.aborted || !dialog.open) return;
    photo = drawOriented(image, item.rotation);
    const scale = Math.min(1, 900 / Math.max(photo.width, photo.height));
    canvas.width = Math.max(1, Math.round(photo.width * scale));
    canvas.height = Math.max(1, Math.round(photo.height * scale));
    drawSelection();
    for (const field of fields) field.addEventListener('input', drawSelection, { signal });
    canvas.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      start = point(event);
      canvas.setPointerCapture(event.pointerId);
    }, { signal });
    canvas.addEventListener('pointermove', drag, { signal });
    canvas.addEventListener('pointerup', (event) => { drag(event); start = null; }, { signal });
  } catch (error) {
    if (signal.aborted) return;
    dialog.close();
    item.status = 'error';
    item.error = error.message || 'This photo could not be opened.';
    render();
  }
}

async function scanSelectedArea(item, photo, definition) {
  setProgress('Reading the selected serial area…');
  try {
    const entry = await readSerialRow(await getSerialWorker(), photo, definition, {
      endingHint: state.endingHint, format: dom.serialFormat.value.toUpperCase(),
    });
    storeSerialRow(item, entry);
    item.status = 'ok';
    item.error = '';
  } catch (error) {
    item.status = 'error';
    item.error = error.message || 'The selected area could not be read.';
  } finally {
    photo.width = photo.height = 1;
  }
}

async function addFiles(fileList) {
  const files = snapshotSelectedImages(fileList);
  if (!files.length) return;
  const newItems = files.map((file) => ({
    id: crypto.randomUUID(),
    file,
    previewUrl: URL.createObjectURL(file),
    codes: [],
    status: 'staged',
    error: '',
    rotation: 0,
  }));
  state.items.push(...newItems);
  render();
}

async function startStagedItems() {
  const stagedItems = state.items.filter((item) => item.status === 'staged');
  for (const item of stagedItems) await processItem(item);
  clearProgress();
}

function downloadCsv() {
  const csv = buildCsv(exportRows());
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `serial-codes-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

async function copyText(text, button, defaultLabel) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
    setTimeout(() => { button.textContent = defaultLabel; }, 1800);
  } catch {
    window.prompt('Copy this code:', text);
  }
}

function copyCodes() {
  return copyText(exportRows().map((row) => row.code).join('\n'), dom.copy, 'Copy codes');
}

function clearBatch() {
  if (!state.items.length || !window.confirm('Clear all photos and results from this active batch?')) return;
  state.items.forEach((item) => {
    URL.revokeObjectURL(item.previewUrl);
    revokeCodePreviews(item);
  });
  state.items = [];
  dom.photoInput.value = '';
  clearProgress();
  render();
}

function updateConnectionStatus() {
  const cached = Boolean(navigator.serviceWorker?.controller);
  dom.status.textContent = cached ? 'On-device · offline cache ready' : 'On-device · initial download needed';
  dom.status.classList.toggle('is-online', !cached && navigator.onLine);
}

dom.photoInput.addEventListener('change', (event) => {
  const files = snapshotSelectedImages(event.target.files);
  addFiles(files);
  event.target.value = '';
});
dom.endingHint.addEventListener('input', () => {
  state.endingHint = normalizeEndingHint(dom.endingHint.value);
  dom.endingHint.value = state.endingHint;
});
dom.copy.addEventListener('click', copyCodes);
dom.export.addEventListener('click', downloadCsv);
dom.clear.addEventListener('click', clearBatch);
function runScan(scan) {
  if (state.scanning || !dom.serialFormat.reportValidity()) return;
  const invalidCount = dom.list.querySelector('.expected-count input:invalid');
  if (invalidCount) {
    invalidCount.reportValidity();
    return;
  }
  state.scanning = true;
  render();
  void Promise.resolve().then(scan).finally(() => {
    state.scanning = false;
    clearProgress();
    render();
  });
  return true;
}

dom.startScan.addEventListener('click', () => runScan(startStagedItems));
dom.version.textContent = `v${APP_VERSION}`;

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then(updateConnectionStatus).catch(() => {
    dom.status.textContent = 'On-device · install cache unavailable';
  });
  navigator.serviceWorker.addEventListener('controllerchange', updateConnectionStatus);
}
window.addEventListener('online', updateConnectionStatus);
window.addEventListener('offline', updateConnectionStatus);
updateConnectionStatus();
render();
