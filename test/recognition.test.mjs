import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCATOR_MAX_LENGTH, LOCATOR_MIN_LENGTH, ORIENTATIONS, ambiguousPair, chooseUniqueCandidates, glyphResolutionConflicts, glyphResolutionNeedsReview, isPlausibleLocatorLine, locatorCrops, offsetSerialCrop, recoveryRegions, sameSerialRow, shouldScanLocatorCrops } from '../public/recognition.js';

const serialLine = {
  text: 'F4MU6RD6P6V7NMK2',
  bbox: { x0: 100, y0: 200, x1: 500, y1: 250 },
};

test('limits automatic scans to the decoded image orientation', () => {
  assert.deepEqual(ORIENTATIONS, [0]);
});

test('keeps plausible serial lines without presuming a suffix or QR payload', () => {
  assert.equal(isPlausibleLocatorLine(serialLine), true);
  assert.equal(isPlausibleLocatorLine({ ...serialLine, text: 'ABCDEFGHIJKLMNQ9' }), true);
  assert.equal(isPlausibleLocatorLine({ ...serialLine, text: 'A'.repeat(LOCATOR_MIN_LENGTH - 1) }), false);
  assert.equal(isPlausibleLocatorLine({ ...serialLine, text: 'A'.repeat(LOCATOR_MAX_LENGTH + 1) }), false);
});

test('adds padding to a locator crop but keeps it inside the source image', () => {
  assert.deepEqual(locatorCrops([serialLine], 600, 500), [{ x: 62, y: 177, width: 476, height: 96, locatorText: 'F4MU6RD6P6V7NMK2', locatorConfidence: 0, ambiguousGlyphs: [], bounds: serialLine.bbox }]);
  assert.deepEqual(locatorCrops([{ ...serialLine, bbox: { x0: 2, y0: 2, x1: 30, y1: 26 } }], 100, 100), [{ x: 0, y: 0, width: 54, height: 42, locatorText: 'F4MU6RD6P6V7NMK2', locatorConfidence: 0, ambiguousGlyphs: [], bounds: { x0: 2, y0: 2, x1: 30, y1: 26 } }]);
  assert.deepEqual(locatorCrops([{ ...serialLine, bbox: { x0: 2, y0: 2, x1: 30, y1: 12 } }], 100, 100), []);
});

test('rescans a plausible partial locator instead of discarding a recoverable serial', () => {
  const partialCrop = locatorCrops([{ ...serialLine, text: 'F4MU6RD6P6V7NMK' }], 600, 500);
  assert.equal(partialCrop[0].locatorText.length, 15);
  assert.equal(shouldScanLocatorCrops(partialCrop), true);
  assert.equal(shouldScanLocatorCrops([]), false);
});

test('retains exact 2/Z, 4/A, and 8/B glyph bounds for a focused recheck', () => {
  const text = 'F4AU8BD6P6V72MKZ';
  const line = {
    ...serialLine,
    text,
    words: [{
      symbols: [...text].map((value, index) => ({
        text: value,
        bbox: { x0: index * 10, y0: 10, x1: (index * 10) + 8, y1: 30 },
      })),
    }],
  };
  assert.deepEqual(locatorCrops([line], 600, 500)[0].ambiguousGlyphs, [
    { index: 1, value: '4', bbox: { x0: 10, y0: 10, x1: 18, y1: 30 } },
    { index: 2, value: 'A', bbox: { x0: 20, y0: 10, x1: 28, y1: 30 } },
    { index: 4, value: '8', bbox: { x0: 40, y0: 10, x1: 48, y1: 30 } },
    { index: 5, value: 'B', bbox: { x0: 50, y0: 10, x1: 58, y1: 30 } },
    { index: 12, value: '2', bbox: { x0: 120, y0: 10, x1: 128, y1: 30 } },
    { index: 15, value: 'Z', bbox: { x0: 150, y0: 10, x1: 158, y1: 30 } },
  ]);
});

test('keeps a serial in review when its crop and glyph recheck disagree', () => {
  assert.equal(glyphResolutionConflicts('F4MU6RD6P6V7NMK2', [{ index: 15, value: 'Z' }]), true);
  assert.equal(glyphResolutionConflicts('F4MU6RD6P6V7NMK2', [{ index: 15, value: '2' }]), false);
  assert.equal(glyphResolutionConflicts('F4MU6RD6P6V7NMK2', [{ index: 15, value: '' }]), false);
  assert.equal(glyphResolutionConflicts('F4MU6RD6P6V7NMK2', [{ index: 15, value: 'Z' }], 1), false);
  assert.equal(glyphResolutionNeedsReview('F4MU6RD6P6V7NMK2', [{ index: 15, value: '' }], 1), false);
});

test('deduplicates the same serial while retaining the safest reading', () => {
  const candidates = chooseUniqueCandidates([
    { code: 'F4MU6RD6P6V7NMK2', trusted: false, confidence: 99, agreement: 2 },
    { code: 'F4MU6RD6P6V7NMK2', trusted: true, confidence: 90, agreement: 3 },
    { code: '9QW3E8R7T6Y5U4I1', trusted: false, confidence: 91, agreement: 1 },
  ]);
  assert.deepEqual(candidates, [
    { code: 'F4MU6RD6P6V7NMK2', trusted: true, confidence: 90, agreement: 3 },
    { code: '9QW3E8R7T6Y5U4I1', trusted: false, confidence: 91, agreement: 1 },
  ]);
});

test('recovery can keep smaller and incomplete lines rejected by the initial locator', () => {
  const line = { ...serialLine, text: 'F4MU6RD6P', bbox: { ...serialLine.bbox, y1: 220 } };
  assert.deepEqual(locatorCrops([line], 600, 2000), []);
  assert.equal(locatorCrops([line], 600, 2000, true).length, 1);
});

test('recognizes the same physical row across passes, even if the read changes', () => {
  const original = serialLine.bbox;
  assert.equal(sameSerialRow(original, { x0: 110, x1: 520, y0: 205, y1: 255 }), true);
  assert.equal(sameSerialRow(original, { ...original, y0: 251, y1: 300 }), false);
  assert.equal(sameSerialRow(original, { ...original, x0: 510, x1: 910 }), false);
});

test('checks all ambiguous pairs and respects a known ending', () => {
  assert.equal(ambiguousPair('A'), '4A');
  assert.equal(ambiguousPair('4'), '4A');
  assert.equal(ambiguousPair('2'), '2Z');
  assert.equal(ambiguousPair('Z'), '2Z');
  assert.equal(ambiguousPair('8'), '8B');
  assert.equal(ambiguousPair('B'), '8B');
  assert.equal(ambiguousPair('C'), '');
  assert.equal(glyphResolutionNeedsReview('F4AU8BD6P6V72MKZ', [{ index: 4, value: 'B' }]), true);
  assert.equal(glyphResolutionNeedsReview('F4AU8BD6P6V72MKZ', [{ index: 4, value: '8' }]), false);
  assert.equal(glyphResolutionNeedsReview('F4MU6RD6P6V7NMK2', [{ index: 1, value: 'A' }]), true);
  assert.equal(glyphResolutionNeedsReview('F4MU6RD6P6V7NMK2', [{ index: 1, value: '4' }]), false);
});

test('recovery regions overlap, cover the photo and include an interior band', () => {
  const regions = recoveryRegions(900, 360);
  assert.equal(regions.length, 9);
  assert.deepEqual(regions[0], { x: 0, y: 0, width: 360, height: 240 });
  assert.deepEqual(regions[4], { x: 270, y: 60, width: 360, height: 240 });
  assert.deepEqual(regions[8], { x: 540, y: 120, width: 360, height: 240 });
});

test('regional crop positions map back to the original photo for masking and glyph checks', () => {
  const bounds = { x0: 30, y0: 20, x1: 210, y1: 45 };
  const crop = {
    x: 5, y: 4, width: 240, height: 56, bounds,
    ambiguousGlyphs: [{ index: 1, value: 'A', bbox: { x0: 40, y0: 20, x1: 49, y1: 45 } }],
  };
  const mapped = offsetSerialCrop(crop, { x: 540, y: 60 });
  assert.deepEqual(mapped.bounds, { x0: 570, y0: 80, x1: 750, y1: 105 });
  assert.deepEqual(mapped.ambiguousGlyphs[0].bbox, { x0: 580, y0: 80, x1: 589, y1: 105 });
  assert.equal(mapped.x, 545);
  assert.equal(mapped.y, 64);
});
