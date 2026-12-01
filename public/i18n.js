// Each row contains English, Japanese, and Traditional Chinese, in that order.
const languages = ['en', 'ja', 'zh-Hant'];
const messages = {
  language: ['Language', '言語', '語言'],
  title: ['Offline Code Reader', 'オフラインコードリーダー', '離線序號辨識器'],
  description: ['Read fixed-format serial codes from photos without uploading them.', '写真をアップロードせずに、決まった形式のシリアルコードを読み取ります。', '無需上傳照片，即可辨識固定格式的序號。'],
  privacy: ['PRIVATE, ON-DEVICE OCR', '端末内で完結するOCR', '私密的裝置端 OCR'],
  lede: ['Read 16-character printed serials from your photos. Nothing is uploaded.', '写真に写った16文字のシリアルコードを読み取ります。写真はアップロードされません。', '辨識照片中印刷的 16 字元序號。照片不會上傳。'],
  addPhotos: ['Add code photos', 'コードの写真を追加', '新增序號照片'],
  photoHelp: ['Photos can contain one or more 16-character serial codes, anywhere in the frame. QR codes are ignored.', '写真のどの位置にある16文字のシリアルコードも読み取れます。複数のコードに対応し、QRコードは読み取りません。', '可辨識照片中任意位置的一組或多組 16 字元序號。系統會略過 QR 碼。'],
  ending: ['Known ending', '末尾の文字', '已知的結尾字元'],
  optional: ['(optional)', '（任意）', '（選填）'],
  endingPlaceholder: ['2 or K2', '2 または K2', '2 或 K2'],
  endingHelp: ['Set one or two known final characters before scanning. Change it, then re-scan existing photos.', '読み取り前に、分かっている末尾の1〜2文字を入力します。変更した場合は、写真を再度読み取ってください。', '掃描前輸入已知的最後一至兩個字元。變更後可重新掃描已加入的照片。'],
  pattern: ['Character pattern', '文字パターン', '字元格式'],
  patternHelp: ['For a known format, enter 16 positions. Use L for letter, D for digit, and ? for either.', '形式が分かっている場合は、16文字分を指定します。英字は L、数字は D、どちらでもよい場合は ? を使います。', '若已知格式，請輸入 16 個位置。L 代表英文字母，D 代表數字，? 代表兩者皆可。'],
  selectPhotos: ['Select photos', '写真を選択', '選擇照片'],
  startScan: ['Start scan', '読み取り開始', '開始掃描'],
  scanHint: ['Rotate any sideways photo in the staged list, then choose Start scan. This release uses a K2-tuned reader for K2-ending serial crops. The first run downloads OCR files once; later use works offline.', '一覧で横向きの写真を回転させてから「読み取り開始」を選択してください。末尾が K2 のコードに調整した認識モデルを使用します。初回のみOCRファイルをダウンロードし、以降はオフラインで使えます。', '先在待掃描清單中旋轉方向不正確的照片，再選擇「開始掃描」。辨識器針對以 K2 結尾的序號影像調校。OCR 檔案只需在首次使用時下載，之後可離線使用。'],
  preparing: ['Preparing OCR…', 'OCRを準備中…', '正在準備 OCR…'],
  batch: ['BATCH RESULTS', '一括読み取り結果', '批次掃描結果'],
  noPhotos: ['No photos yet', '写真がありません', '尚未加入照片'],
  copyCodes: ['Copy codes', 'コードをまとめてコピー', '複製所有序號'],
  exportCsv: ['Export CSV', 'CSVを出力', '匯出 CSV'],
  clearBatch: ['Clear batch', '一括クリア', '清除批次'],
  empty: ['Each image remains on this device. Codes that are not safely confirmed by repeated scans will ask for your review.', '画像は端末内に保存されます。繰り返し読み取っても確定できないコードは、目視で確認してください。', '所有影像都留在此裝置上。多次掃描仍無法確認的序號會請你檢查。'],
  footer: ['On-device OCR · nothing is uploaded', '端末内OCR · アップロードなし', '裝置端 OCR · 無需上傳'],
  cropTitle: ['Select one serial', 'コードを1つ選択', '選取一組序號'],
  cropHelp: ['Drag around one code, leaving a small margin. Or enter the box edges as percentages of the photo.', '余白を少し残して、コードを1つ囲むようにドラッグします。枠の位置を写真に対する割合（%）で入力することもできます。', '拖曳框選一組序號，四周留一點空間。也可以輸入框線在照片中的百分比位置。'],
  left: ['Left', '左', '左'],
  top: ['Top', '上', '上'],
  right: ['Right', '右', '右'],
  bottom: ['Bottom', '下', '下'],
  cancel: ['Cancel', 'キャンセル', '取消'],
  scanArea: ['Scan area', '選択範囲を読み取る', '掃描選取範圍'],
  ready: ['Ready to scan', '読み取り待ち', '等待掃描'],
  reading: ['Reading', '読み取り中', '掃描中'],
  unreadable: ['Could not read', '読み取り失敗', '無法辨識'],
  codeFound: ['{count} code found', '{count}件のコードを検出', '找到 {count} 組序號'],
  codesFound: ['{count} codes found', '{count}件のコードを検出', '找到 {count} 組序號'],
  allPasses: ['all {passes}', '全{passes}回', '全部 {passes} 次'],
  confirmed: ['Confirmed by {agreement} crop passes · average confidence {confidence}%', '切り出し画像の読み取りで確認（一致: {agreement}、平均信頼度: {confidence}%）', '裁切影像比對已確認（一致次數：{agreement}，平均信心度：{confidence}%）'],
  verified: ['Confirmed by you', '確認済み', '已手動確認'],
  mismatch: ['This read conflicts with the expected letter and digit positions.', '読み取ったコードの英字と数字の位置が、指定の形式と一致しません。', '辨識結果的字母與數字位置不符合指定的格式。'],
  ambiguous: ['A 2/Z, 4/A, or 8/B recheck did not confirm the read. Please check the crop.', '再確認でも 2 と Z、4 と A、または 8 と B を区別できませんでした。切り出し画像を確認してください。', '複查後仍無法區分 2／Z、4／A 或 8／B。請檢查裁切影像。'],
  review: ['Matching reads: {agreement} ({confidence}% confidence). Please check the code.', '一致した読み取り: {agreement}（信頼度 {confidence}%）。コードを確認してください。', '一致的辨識次數：{agreement}（信心度 {confidence}%）。請檢查序號。'],
  enterCode: ['Enter the printed code.', '印字されたコードを入力してください。', '請輸入印刷的序號。'],
  onePhoto: ['{count} photo in this batch', 'このバッチに写真{count}枚', '此批次有 {count} 張照片'],
  manyPhotos: ['{count} photos in this batch', 'このバッチに写真{count}枚', '此批次有 {count} 張照片'],
  countMismatch: ['Expected {expected} codes. Found {found} rows with a full read. Check the photo for missing or extra rows.', '予定は{expected}件で、完全に読み取れた行は{found}件です。見落としや余分な行がないか写真を確認してください。', '預計有 {expected} 組序號，已完整辨識 {found} 列。請查看照片有沒有遺漏或多出的序號。'],
  codePlaceholder: ['16-CHARACTER CODE', '16文字のコード', '16 字元序號'],
  codeLabel: ['Serial code {number} for {name}', '{name} のシリアルコード {number}', '{name} 的序號 {number}'],
  cropAlt: ['High-resolution serial crop for {name}', '{name} の高解像度のコード切り出し画像', '{name} 的高解析度序號裁切影像'],
  confirmCode: ['Confirm code', 'コードを確認', '確認序號'],
  rescanArea: ['Re-scan this area', 'この範囲を再読み取り', '重新掃描此範圍'],
  areaRetryFailed: ['No complete code from this area. Check the current read or try again.', 'この範囲から完全なコードを読み取れませんでした。現在の結果を確認するか、再試行してください。', '無法從此範圍讀出完整序號。請檢查目前的結果或重試。'],
  copyCode: ['Copy code', 'コードをコピー', '複製序號'],
  photoAlt: ['Photo: {name}', '写真: {name}', '照片：{name}'],
  expected: ['Expected codes (optional)', 'コードの予定件数（任意）', '預計序號數量（選填）'],
  expectedLabel: ['Expected codes for {name} (optional)', '{name} のコードの予定件数（任意）', '{name} 的預計序號數量（選填）'],
  wholeCount: ['Enter a whole code count.', 'コードの件数を整数で入力してください。', '請輸入整數作為序號數量。'],
  clearerPhoto: ['Try a clearer photo or rescan.', 'より鮮明な写真を使うか、再度読み取ってください。', '請使用更清晰的照片或重新掃描。'],
  selectedAngle: ['{angle}° selected before scan', '読み取り時の回転角度: {angle}°', '掃描方向已轉動 {angle}°'],
  selectedOrientation: ['Image orientation selected', '写真の向きを設定済み', '已設定照片方向'],
  rotate: ['Rotate 90°', '90°回転', '旋轉 90°'],
  retry: ['Retry scan', '読み取りを再試行', '重試掃描'],
  rescan: ['Re-scan photo', '写真を再読み取り', '重新掃描照片'],
  findMissing: ['Find missing codes', '見落としたコードを探す', '尋找遺漏的序號'],
  selectArea: ['Select code area', 'コードの範囲を選択', '選取序號範圍'],
  orientation: ['Change orientation', '写真の向きを変更', '變更照片方向'],
  imageOpen: ['This image could not be opened.', 'この画像を開けませんでした。', '無法開啟此影像。'],
  localReading: ['Reading serial codes locally…', '端末内でコードを読み取り中…', '正在裝置上辨識序號…'],
  timeout: ['OCR startup timed out after {seconds} seconds. Reload the app and try again.', 'OCRを{seconds}秒以内に起動できませんでした。アプリを再読み込みして、もう一度お試しください。', 'OCR 啟動超過 {seconds} 秒。請重新載入應用程式後再試。'],
  startupError: ['Offline OCR could not start: {reason}', 'オフラインOCRを起動できませんでした: {reason}', '無法啟動離線 OCR：{reason}'],
  locateMissed: ['Looking for missed serial rows…', '見落としたコードの行を検索中…', '正在尋找遺漏的序號列…'],
  locate: ['Locating serial rows…', 'コードの行を検索中…', '正在定位序號列…'],
  readRows: ['Reading serial rows…', 'コードの行を読み取り中…', '正在辨識序號列…'],
  attempt: ['Attempt {number} of {total}', '試行 {number}/{total}', '第 {number} 次嘗試，共 {total} 次'],
  noCodes: ['No 16-character serial codes were detected in this photo.', 'この写真から16文字のシリアルコードが見つかりませんでした。', '這張照片中找不到 16 字元的序號。'],
  imageProcessing: ['The image could not be processed.', '画像を処理できませんでした。', '無法處理此影像。'],
  readArea: ['Reading the selected serial area…', '選択した範囲を読み取り中…', '正在掃描所選的序號範圍…'],
  areaError: ['The selected area could not be read.', '選択した範囲を読み取れませんでした。', '無法辨識所選的範圍。'],
  copied: ['Copied', 'コピーしました', '已複製'],
  copyPrompt: ['Copy this code:', 'このコードをコピー:', '複製此序號：'],
  clearPrompt: ['Clear all photos and results from this active batch?', 'このバッチの写真と結果をすべて消去しますか？', '要清除這個批次的所有照片和結果嗎？'],
  checkingCache: ['Checking offline cache…', 'オフラインキャッシュを確認中…', '正在檢查離線快取…'],
  cacheReady: ['On-device · offline cache ready', '端末内処理 · オフライン利用可能', '裝置端處理 · 可離線使用'],
  downloadNeeded: ['On-device · initial download needed', '端末内処理 · 初回ダウンロードが必要', '裝置端處理 · 首次使用需下載'],
  cacheUnavailable: ['On-device · install cache unavailable', '端末内処理 · オフラインキャッシュを利用できません', '裝置端處理 · 無法使用離線快取'],
};

const storageKey = 'offline-code-reader-language';

export function getLanguage() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (languages.includes(saved)) return saved;
  } catch {
    // The reader can still switch languages when storage is unavailable.
  }
  return 'en';
}

export function saveLanguage(language) {
  try {
    localStorage.setItem(storageKey, language);
  } catch {
    // The selection still applies to the current page.
  }
}

export function translate(language, key, values = {}) {
  const index = Math.max(0, languages.indexOf(language));
  return messages[key][index].replace(/\{(\w+)\}/g, (_, name) => values[name]);
}
