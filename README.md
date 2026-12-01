# Offline Code Reader

A static, mobile-first PWA that reads 16-character printed serial codes — one or many per photo, anywhere in the frame. It is built for GitHub Pages and processes everything on the device.

## Privacy and offline behavior

- No application API, analytics, telemetry, image upload, or third-party CDN is used.
- OCR JavaScript, WebAssembly, English locator data, and the bundled K2-specific serial model are vendored under `public/vendor/`.
- On the first GitHub Pages visit, the service worker caches the full app. After cache installation it starts and processes photos offline.
- Photos and results remain in memory for the active batch. `Clear batch` releases them; a CSV is only created when the user explicitly exports one.

The app needs access to its own local assets on first use, so it must be loaded from GitHub Pages (or another static web server), not opened as a `file://` HTML file. After that initial cache is complete, turn on airplane mode to use it offline.

## Use

1. Open the hosted page and wait for the status chip to say `offline cache ready`.
2. Optionally install it from the browser's **Add to Home Screen** / **Install app** action.
3. Optionally enter the known ending or character pattern for the batch. After selecting photos, set **Expected codes** on each photo where you know the count. Rotate any sideways photos in the staged list and choose **Start scan**.
4. `Ready` means every executed scan pass agreed at high confidence. `Needs review` means that code will not be trusted or exported until you inspect/edit it into a valid 16-character code.
5. Copy trusted codes or export a CSV (one row per code, with its index within the photo).

The app version is shown in the page footer; `npm run check:version` keeps `package.json`, the web manifest, and the UI constant in sync.

## GitHub Pages publishing

1. Create an empty GitHub repository.
2. Add this project’s `public/` contents to the repository root. Do not add `node_modules/`.
3. In **Settings → Pages**, set the deployment source to **Deploy from a branch** and choose the root of the default branch.
4. Open the resulting HTTPS URL once while online and wait for the cache-ready status.

For a project-site URL such as `https://account.github.io/repository/`, keep all files in the same `public/` directory as supplied; the app intentionally uses relative paths.

## Development checks

```sh
npm test
npm run check:no-network
npm run check:assets
npm run check:version
python3 -m http.server 8080 --directory public
```

Then open `http://localhost:8080`. The service worker works only on `localhost` or HTTPS.

## Accuracy contract

A full-resolution sparse-text pass finds likely serial rows, then the K2 model reads each row in color and grayscale. The scan uses the selected photo orientation. When the expected count is short or the first scan finds no complete reads, the app makes up to three recovery attempts with different OCR settings. Each pass masks rows that already have a complete read. The final attempt also searches overlapping sections if the whole-photo search is still short. Recovery stops as soon as the expected count is met, or after the first complete read if no count was entered. **Find missing codes** also lets you retry manually while keeping your existing results. The app counts rows by position and shows any remaining mismatch. Batch copy and export include each verified serial once per photo.

A code becomes `Ready` when its crop passes agree and meet the confidence threshold, its focused glyph checks agree, and it fits any supplied character pattern. An optional known ending replaces one or two final characters in a full-length read. Outside that ending, `2`/`Z`, `4`/`A`, and `8`/`B` get focused rechecks with the English model. For a known character pattern, enter 16 positions using `L` for a letter, `D` for a digit, or `?` for either. A pattern can trigger an alternate segmentation pass. Reads that still conflict with the pattern need review.

For an existing row that needs review, choose **Re-scan this area** beside **Confirm code** to retry its crop. If the locator misses a row, choose **Select code area** on the photo and draw a box around that serial. The app reads that area at full resolution and lets you enter the printed code if it cannot read all 16 characters.

The app locates candidate serial lines with the stock English OCR model, then reads each serial crop with the bundled K2-specific model. It was fine-tuned only with the owner's private K2-ending serial labels, so it should be used for that K2-ending format rather than as a general serial model.

## Owner-only training data

The public site does not collect or export training data. To create your own private set from local photos, run a local static server from the repository root and open [tools/training-set-builder.html](tools/training-set-builder.html). Rotate photos before its single OCR pass, type each complete 16-character serial, then download the self-contained JSON. It contains serial-panel crops and labels only. Train your model separately; once you provide the trained data file, it can be bundled into the public scanner for every visitor without accepting any visitor data.

Convert that JSON into Tesseract-compatible PNG and transcription pairs locally:

```sh
node scripts/convert-training-set.mjs private-serial-training-set.json training-ground-truth
```

This creates `serial-0001.png` beside `serial-0001.gt.txt` for each labeled crop. Both the downloaded dataset and generated directory are ignored by Git.

## Third-party notices

The vendored OCR runtime uses Tesseract.js, Tesseract.js Core, and English data from `@tesseract.js-data/eng`. Licenses are included in `public/vendor/licenses/`.
