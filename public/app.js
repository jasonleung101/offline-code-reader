import { applyEndingHint, buildCsv, canConfirmSerial, canCopySerial, chooseCandidates, isValidSerial, matchesSerialFormat, normalizeEndingHint, normalizeSerial } from './serial.js';
import { snapshotSelectedImages } from './photo-files.js';
import { getLanguage, saveLanguage, translate } from './i18n.js';
import { ambiguousPair, ambiguousSymbols, chooseUniqueCandidates, compareCandidates, glyphResolutionNeedsReview, locatorCrops, offsetSerialCrop, recoveryRegions, sameSerialRow } from './recognition.js';

export const APP_VERSION = '0.5.3';

const LOCATOR_PROFILES = {
  initial: { psm: '11', threshold: '0' },
  recovery: { psm: '11', threshold: '2' },
  targeted: { psm: '6', threshold: '2' },
  adaptiveOtsu: { psm: '11', threshold: '1' },
  region: { psm: '11', threshold: '1' },
};
const RECOVERY_MODES = ['recovery', 'targeted', 'adaptiveOtsu'];

const OCR_START_TIMEOUT_MS = 30000;
const SERIAL_WHITELIST = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const LOCATOR_MODEL_LANGUAGE = 'eng';
const SERIAL_MODEL_LANGUAGE = 'serial_k2';
const state = {
  items: [], locatorWorkerPromise: null, serialWorkerPromise: null, endingHint: '', scanning: false,
  language: getLanguage(), progress: null, cacheUnavailable: false,
};

const t = (key, values) => translate(state.language, key, values);

class ReaderError extends Error {
  constructor(key, values, cause) {
    super(key, { cause });
    this.key = key;
    this.values = values;
  }
}

function errorText(error) {
  if (!(error instanceof ReaderError)) return error.message || String(error);
  const values = error.cause ? { ...error.values, reason: errorText(error.cause) } : error.values;
  return t(error.key, values);
}

const dom = {
  photoInput: document.querySelector('#photo-input'),
  language: document.querySelector('#language-select'),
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

function setProgress(key, percent = 0, count = '', attempt = 0) {
  state.progress = { key, count, attempt };
  dom.progressSection.hidden = false;
  updateProgressLabels();
  dom.progressBar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  dom.progressTrack.setAttribute('aria-valuenow', String(Math.round(percent)));
}

function updateProgressLabels() {
  if (!state.progress) return;
  const { key, count, attempt } = state.progress;
  const attemptLabel = attempt ? t('attempt', { number: attempt, total: RECOVERY_MODES.length }) : '';
  dom.progressText.textContent = t(key);
  dom.progressCount.textContent = [attemptLabel, count].filter(Boolean).join(' · ');
}

function clearProgress() {
  state.progress = null;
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
  if (item.status === 'staged') return t('ready');
  if (item.status === 'processing') return t('reading');
  if (item.status === 'error') return t('unreadable');
  const found = foundRowCount(item);
  return t(found === 1 ? 'codeFound' : 'codesFound', { count: found });
}

function entryLabel(entry) {
  const agreement = entry.agreement === entry.passes ? t('allPasses', { passes: entry.passes }) : `${entry.agreement}/${entry.passes}`;
  if (entry.status === 'ready') return t('confirmed', { agreement, confidence: entry.confidence });
  if (entry.status === 'verified') return t('verified');
  if (entry.areaRetryFailed) return t('areaRetryFailed');
  if (entry.formatMismatch) return t('mismatch');
  if (entry.ambiguityNeedsReview) return t('ambiguous');
  if (entry.code) return t('review', { agreement, confidence: entry.confidence });
  return t('enterCode');
}

function render() {
  const hasItems = state.items.length > 0;
  dom.resultsTitle.textContent = hasItems ? t(state.items.length === 1 ? 'onePhoto' : 'manyPhotos', { count: state.items.length }) : t('noPhotos');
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
  message.textContent = message.hidden ? '' : t('countMismatch', { expected: item.expectedCount, found });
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
  input.placeholder = t('codePlaceholder');
  input.setAttribute('aria-label', t('codeLabel', { number: item.codes.indexOf(entry) + 1, name: item.file.name }));
  input.setAttribute('aria-invalid', String(entry.code.length > 0 && !isValidSerial(entry.code)));
  input.addEventListener('input', () => {
    const position = normalizeSerial(input.value.slice(0, input.selectionStart)).length;
    entry.code = normalizeSerial(input.value);
    entry.areaRetryFailed = false;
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
    preview.alt = t('cropAlt', { name: item.file.name });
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
    confirm.textContent = t('confirmCode');
    confirm.disabled = state.scanning;
    confirm.addEventListener('click', () => {
      entry.status = 'verified';
      render();
    });
    actions.append(confirm);
  }

  if (entry.status === 'review' && entry.cropBounds) {
    const rescan = document.createElement('button');
    rescan.type = 'button';
    rescan.className = 'secondary-button';
    rescan.textContent = t('rescanArea');
    rescan.disabled = state.scanning;
    rescan.addEventListener('click', () => runScan(() => rescanSerialArea(item, entry)));
    actions.append(rescan);
  }

  if (canCopySerial(entry)) {
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'secondary-button';
    copy.textContent = t('copyCode');
    copy.addEventListener('click', () => copyText(entry.code, copy, 'copyCode'));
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
  image.alt = t('photoAlt', { name: item.file.name });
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
  countField.textContent = t('expected');
  const countInput = document.createElement('input');
  countInput.type = 'number';
  countInput.min = '1';
  countInput.step = '1';
  countInput.setAttribute('aria-label', t('expectedLabel', { name: item.file.name }));
  countInput.value = item.expectedCountInput ?? '';
  countInput.disabled = state.scanning;
  const updateCountValidity = () => {
    countInput.setCustomValidity(countInput.value && !Number.isSafeInteger(countInput.valueAsNumber) ? t('wholeCount') : '');
  };
  updateCountValidity();
  countField.append(countInput);
  const countMessage = document.createElement('p');
  countMessage.className = 'result-detail count-message';
  countMessage.hidden = true;
  if (item.status === 'ok' || item.status === 'error') updateCountMessage(item, countMessage);
  countInput.addEventListener('input', () => {
    const count = countInput.valueAsNumber;
    item.expectedCountInput = countInput.value;
    updateCountValidity();
    item.expectedCount = countInput.validity.valid && count > 0 ? count : null;
    if (item.status === 'ok' || item.status === 'error') updateCountMessage(item, countMessage);
  });
  main.append(countField, countMessage);

  if (item.status === 'error') {
    const detail = document.createElement('div');
    detail.className = 'result-detail';
    detail.textContent = item.error ? errorText(item.error) : t('clearerPhoto');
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
    orientation.textContent = item.rotation ? t('selectedAngle', { angle: item.rotation }) : t('selectedOrientation');
    const rotate = document.createElement('button');
    rotate.type = 'button';
    rotate.className = 'secondary-button';
    rotate.textContent = t('rotate');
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
    retry.textContent = item.status === 'error' && !item.codes.length ? t('retry') : t('rescan');
    retry.disabled = state.scanning;
    retry.addEventListener('click', () => runScan(() => processItem(item)));
    const recover = document.createElement('button');
    recover.type = 'button';
    recover.className = 'primary-button';
    recover.textContent = t('findMissing');
    recover.disabled = state.scanning;
    recover.addEventListener('click', () => runScan(() => processItem(item, true)));
    const manual = document.createElement('button');
    manual.type = 'button';
    manual.className = 'secondary-button';
    manual.textContent = t('selectArea');
    manual.disabled = state.scanning;
    manual.addEventListener('click', () => selectCodeArea(item));
    const changeOrientation = document.createElement('button');
    changeOrientation.type = 'button';
    changeOrientation.className = 'secondary-button';
    changeOrientation.textContent = t('orientation');
    changeOrientation.disabled = state.scanning;
    changeOrientation.addEventListener('click', () => {
      revokeCodePreviews(item);
      item.codes = [];
      item.status = 'staged';
      render();
    });
    actions.append(recover, retry, changeOrientation, manual);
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
    image.onerror = () => { URL.revokeObjectURL(url); reject(new ReaderError('imageOpen')); };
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

function withTimeout(promise, timeoutMs, error) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = window.setTimeout(() => reject(error), timeoutMs);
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
        setProgress('localReading', percent);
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
      new ReaderError('timeout', { seconds: Math.round(OCR_START_TIMEOUT_MS / 1000) }),
    ).catch((error) => {
      state[workerPromiseKey] = null;
      throw new ReaderError('startupError', undefined, error);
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

async function scanPass(worker, canvas, mode) {
  const { psm, threshold } = LOCATOR_PROFILES[mode];
  await worker.setParameters({
    tessedit_char_whitelist: SERIAL_WHITELIST,
    tessedit_pageseg_mode: psm,
    thresholding_method: threshold,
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
  return [{
    text: code,
    confidence: Math.round(result.data.confidence),
    glyphs: line ? ambiguousSymbols(line) : [],
    bounds: line?.bbox,
  }];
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
    const { endingHint, format, recovery, areaRetry = false, previousCode } = options;
    const applyHint = (pass) => pass.map((read) => ({ ...read, text: applyEndingHint(read.text, endingHint) }));
    const passes = [];
    for (const variant of variants) passes.push(applyHint(await scanSerialCrop(worker, variant, areaRetry)));
    const needsFormatRetry = format && !chooseCandidates(passes)
      .some((candidate) => candidate.trusted && matchesSerialFormat(candidate.code, format));
    if (!areaRetry && (needsFormatRetry || (recovery && passes.every((pass) => !pass.length)))) {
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
    const matchingReads = passes.flat().filter((read) => read.text === code);
    const glyphRead = matchingReads.find((read) => read.glyphs.length);
    if (glyphRead) addChecks(glyphRead.glyphs, crop);
    if (isValidSerial(locatorCode)) addChecks(definition.ambiguousGlyphs, photo);

    const resolutions = [];
    for (const { glyph, source } of checks.values()) {
      resolutions.push(await resolveAmbiguousGlyph(await getLocatorWorker(), source, glyph));
    }
    const unconfirmedGlyph = [...code.slice(0, code.length - endingHint.length)].some((value, index) =>
      ambiguousPair(value) && !checks.has(`${index}:${ambiguousPair(value)}`));
    const ambiguityNeedsReview = unconfirmedGlyph || glyphResolutionNeedsReview(code, resolutions, endingHint.length);
    const changedRead = areaRetry && isValidSerial(previousCode) && code !== previousCode;
    const formatMismatch = Boolean(code) && !matchesSerialFormat(code, format);
    const trusted = candidate?.trusted && !ambiguityNeedsReview && !changedRead && !formatMismatch;
    const lineBounds = definition.manual ? matchingReads.find((read) => read.bounds)?.bounds : null;
    const bounds = lineBounds ? {
      x0: definition.x + lineBounds.x0, x1: definition.x + lineBounds.x1,
      y0: definition.y + lineBounds.y0, y1: definition.y + lineBounds.y1,
    } : definition.bounds;
    return {
      ...candidate, code, ambiguityNeedsReview, formatMismatch, bounds,
      cropBounds: { x: definition.x, y: definition.y, width: definition.width, height: definition.height },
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

function maskSerialRow(context, { x0, y0, x1, y1 }) {
  context.fillStyle = '#fff';
  context.fillRect(Math.floor(x0), Math.floor(y0), Math.ceil(x1) - Math.floor(x0), Math.ceil(y1) - Math.floor(y0));
}

async function scanPhotoRows(item, photo, mode, attempt = 0) {
  const recovery = mode !== 'initial';
  setProgress(recovery ? 'locateMissed' : 'locate', 0, '', attempt);
  const source = recovery ? cloneCanvas(photo) : photo;
  try {
    const context = recovery ? source.getContext('2d') : null;
    if (context) {
      for (const entry of item.codes) {
        if (isValidSerial(entry.code)) maskSerialRow(context, entry.bounds);
      }
    }

    const locator = await getLocatorWorker();
    const options = { endingHint: state.endingHint, format: dom.serialFormat.value.toUpperCase(), recovery };
    async function readCrops(crops) {
      for (const [index, definition] of crops.entries()) {
        if (item.codes.some((entry) => isValidSerial(entry.code) && sameSerialRow(entry.bounds, definition.bounds))) continue;
        setProgress('readRows', (index / crops.length) * 100, `${index + 1}/${crops.length}`, attempt);
        const entry = await readSerialRow(await getSerialWorker(), source, definition, options);
        if (entry) {
          storeSerialRow(item, entry);
          if (context) maskSerialRow(context, entry.bounds);
        }
      }
    }

    const lines = await scanPass(locator, source, mode);
    await readCrops(locatorCrops(lines, source.width, source.height, recovery));

    if (mode === 'adaptiveOtsu') {
      const regions = recoveryRegions(source.width, source.height);
      const target = item.expectedCount ?? 1;
      for (const [index, region] of regions.entries()) {
        if (foundRowCount(item) >= target) break;
        setProgress('locateMissed', (index / regions.length) * 100, `${index + 1}/${regions.length}`, attempt);
        const tile = cropCanvas(source, region);
        try {
          const tileLines = await scanPass(locator, tile, 'region');
          const crops = locatorCrops(tileLines, tile.width, tile.height, true);
          await readCrops(crops.map((crop) => offsetSerialCrop(crop, region)));
        } finally {
          tile.width = tile.height = 1;
        }
      }
    }
  } finally {
    if (recovery) source.width = source.height = 1;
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

async function processItem(item, missingOnly = false) {
  item.status = 'processing';
  item.error = '';
  if (!missingOnly) {
    revokeCodePreviews(item);
    item.codes = [];
  }
  render();
  let photo;
  try {
    photo = drawOriented(await imageFromFile(item.file), item.rotation);
    if (missingOnly) {
      await scanPhotoRows(item, photo, 'adaptiveOtsu');
    } else {
      await scanPhotoRows(item, photo, 'initial');
      const target = item.expectedCount ?? 1;
      for (const [index, mode] of RECOVERY_MODES.entries()) {
        if (foundRowCount(item) >= target) break;
        await scanPhotoRows(item, photo, mode, index + 1);
      }
    }
    item.status = item.codes.length ? 'ok' : 'error';
    if (!item.codes.length) item.error = new ReaderError('noCodes');
  } catch (error) {
    item.status = 'error';
    item.error = error || new ReaderError('imageProcessing');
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
    item.error = error || new ReaderError('imageOpen');
    render();
  }
}

async function rescanSerialArea(item, entry) {
  setProgress('readArea');
  let photo;
  try {
    photo = drawOriented(await imageFromFile(item.file), item.rotation);
    const updated = await readSerialRow(await getSerialWorker(), photo, {
      ...entry.cropBounds, bounds: entry.bounds,
    }, {
      endingHint: state.endingHint, format: dom.serialFormat.value.toUpperCase(),
      areaRetry: true, previousCode: entry.code,
    });
    if (updated) {
      if (entry.cropUrl) URL.revokeObjectURL(entry.cropUrl);
      Object.assign(entry, updated);
    }
    entry.areaRetryFailed = !updated;
  } catch {
    entry.areaRetryFailed = true;
  } finally {
    if (photo) photo.width = photo.height = 1;
  }
}

async function scanSelectedArea(item, photo, definition) {
  setProgress('readArea');
  try {
    const entry = await readSerialRow(await getSerialWorker(), photo, definition, {
      endingHint: state.endingHint, format: dom.serialFormat.value.toUpperCase(),
    });
    storeSerialRow(item, entry);
    item.status = 'ok';
    item.error = '';
  } catch (error) {
    item.status = 'error';
    item.error = error || new ReaderError('areaError');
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

async function copyText(text, button, labelKey) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = t('copied');
    setTimeout(() => { button.textContent = t(labelKey); }, 1800);
  } catch {
    window.prompt(t('copyPrompt'), text);
  }
}

function copyCodes() {
  return copyText(exportRows().map((row) => row.code).join('\n'), dom.copy, 'copyCodes');
}

function clearBatch() {
  if (!state.items.length || !window.confirm(t('clearPrompt'))) return;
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
  const status = cached ? 'cacheReady' : state.cacheUnavailable ? 'cacheUnavailable' : 'downloadNeeded';
  dom.status.textContent = t(status);
  dom.status.classList.toggle('is-online', !cached && navigator.onLine);
}

function applyLanguage() {
  document.documentElement.lang = state.language;
  for (const element of document.querySelectorAll('[data-i18n]')) {
    element.textContent = t(element.dataset.i18n);
  }
  for (const element of document.querySelectorAll('[data-i18n-placeholder]')) {
    element.placeholder = t(element.dataset.i18nPlaceholder);
  }
  const description = document.querySelector('[data-i18n-content]');
  description.content = t(description.dataset.i18nContent);
  updateConnectionStatus();
  updateProgressLabels();
  render();
}

dom.language.value = state.language;
dom.language.addEventListener('change', () => {
  state.language = dom.language.value;
  saveLanguage(state.language);
  applyLanguage();
});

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
    state.cacheUnavailable = true;
    updateConnectionStatus();
  });
  navigator.serviceWorker.addEventListener('controllerchange', updateConnectionStatus);
}
window.addEventListener('online', updateConnectionStatus);
window.addEventListener('offline', updateConnectionStatus);
applyLanguage();
