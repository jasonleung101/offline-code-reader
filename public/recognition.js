// Automatic OCR performs exactly one scan in the image decoder's orientation.
// Any rotation is an explicit user action before a separate rescan.
export const ORIENTATIONS = [0];
export const LOCATOR_MIN_LENGTH = 12;
export const LOCATOR_MAX_LENGTH = 20;
const AMBIGUOUS_PAIRS = ['2Z', '4A', '8B'];

export function ambiguousPair(value) {
  return AMBIGUOUS_PAIRS.find((pair) => value.length === 1 && pair.includes(value)) ?? '';
}

function normalizedLocatorText(text = '') {
  return String(text).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function locatorSymbols(line, text) {
  const symbols = (line?.words ?? []).flatMap((word) => word.symbols ?? []);
  const normalized = symbols.map((symbol) => normalizedLocatorText(symbol.text)).join('');
  if (normalized !== text) return [];
  return symbols.map((symbol, index) => ({ index, value: normalizedLocatorText(symbol.text), bbox: symbol.bbox }));
}

export function ambiguousSymbols(line) {
  return locatorSymbols(line, normalizedLocatorText(line?.text))
    .filter((symbol) => symbol.value && ambiguousPair(symbol.value) && symbol.bbox);
}

export function isPlausibleLocatorLine(line, minLength = LOCATOR_MIN_LENGTH, maxLength = LOCATOR_MAX_LENGTH) {
  const text = normalizedLocatorText(line?.text);
  const box = line?.bbox;
  return text.length >= minLength
    && text.length <= maxLength
    && Number.isFinite(box?.x0)
    && Number.isFinite(box?.y0)
    && Number.isFinite(box?.x1)
    && Number.isFinite(box?.y1)
    && box.x1 > box.x0
    && box.y1 > box.y0;
}

export function locatorCrops(lines, width, height, recovery = false) {
  const minimumLineHeight = recovery ? 16 : Math.max(24, Math.round(height * 0.015));
  return (lines ?? [])
    .filter((line) => recovery ? isPlausibleLocatorLine(line, 8, 24) : isPlausibleLocatorLine(line))
    .filter(({ bbox }) => bbox.y1 - bbox.y0 >= minimumLineHeight)
    .map((line) => {
      const { bbox, confidence } = line;
      const text = normalizedLocatorText(line.text);
      const lineHeight = bbox.y1 - bbox.y0;
      const horizontalPadding = Math.max(24, Math.round(lineHeight * 0.75));
      const verticalPadding = Math.max(16, Math.round(lineHeight * 0.45));
      const x0 = Math.max(0, Math.floor(bbox.x0 - horizontalPadding));
      const y0 = Math.max(0, Math.floor(bbox.y0 - verticalPadding));
      const x1 = Math.min(width, Math.ceil(bbox.x1 + horizontalPadding));
      const y1 = Math.min(height, Math.ceil(bbox.y1 + verticalPadding));
      return {
        x: x0,
        y: y0,
        width: x1 - x0,
        height: y1 - y0,
        locatorText: text,
        locatorConfidence: Math.round(Number(confidence) || 0),
        ambiguousGlyphs: ambiguousSymbols(line),
        bounds: bbox,
      };
    })
    .filter((crop) => crop.width > 0 && crop.height > 0);
}

// The locator is deliberately permissive: crop OCR is the accuracy-critical
// pass, so a missing or mistaken locator character must not prevent a rescan.
export function shouldScanLocatorCrops(crops) {
  return (crops ?? []).length > 0;
}

export function glyphResolutionConflicts(code, resolutions, endingHintLength = 0) {
  const protectedStart = Math.max(0, String(code).length - endingHintLength);
  return (resolutions ?? []).some((resolution) => resolution.value
    && resolution.index < protectedStart
    && String(code)[resolution.index] !== resolution.value);
}

export function glyphResolutionNeedsReview(code, resolutions, endingHintLength = 0) {
  const protectedStart = Math.max(0, String(code).length - endingHintLength);
  return (resolutions ?? []).some((resolution) => resolution.index < protectedStart
    && (!resolution.value || String(code)[resolution.index] !== resolution.value));
}

export function recoveryRegions(width, height) {
  const wide = width >= height;
  const tileWidth = Math.ceil(width * (wide ? 0.4 : 2 / 3));
  const tileHeight = Math.ceil(height * (wide ? 2 / 3 : 0.4));
  const right = width - tileWidth;
  const bottom = height - tileHeight;
  const columns = wide ? [0, Math.round(right / 2), right] : [0, right];
  const rows = [0, Math.round(bottom / 2), bottom];
  return [...new Set(rows)].flatMap((y) =>
    [...new Set(columns)].map((x) => ({ x, y, width: tileWidth, height: tileHeight })));
}

export function offsetSerialCrop(crop, { x, y }) {
  const offset = ({ x0, y0, x1, y1 }) => ({ x0: x0 + x, y0: y0 + y, x1: x1 + x, y1: y1 + y });
  return {
    ...crop,
    x: crop.x + x,
    y: crop.y + y,
    bounds: offset(crop.bounds),
    ambiguousGlyphs: crop.ambiguousGlyphs.map((glyph) => ({ ...glyph, bbox: offset(glyph.bbox) })),
  };
}

export function sameSerialRow(left, right) {
  const horizontal = Math.min(left.x1, right.x1) - Math.max(left.x0, right.x0);
  const vertical = Math.min(left.y1, right.y1) - Math.max(left.y0, right.y0);
  return horizontal > 0 && vertical > 0
    && horizontal >= Math.min(left.x1 - left.x0, right.x1 - right.x0) * 0.5
    && vertical >= Math.min(left.y1 - left.y0, right.y1 - right.y0) * 0.6;
}

export function compareCandidates(left, right) {
  return Number(right.trusted) - Number(left.trusted)
    || right.agreement - left.agreement
    || right.confidence - left.confidence;
}

export function chooseUniqueCandidates(candidates) {
  const byCode = new Map();
  for (const candidate of candidates) {
    const current = byCode.get(candidate.code);
    if (!current || compareCandidates(candidate, current) < 0) byCode.set(candidate.code, candidate);
  }
  return [...byCode.values()].sort(compareCandidates);
}
