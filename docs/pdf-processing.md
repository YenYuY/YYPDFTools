# PDF 處理與效能驗證

從專案根目錄執行 `python3 -m http.server 8000 --bind 127.0.0.1`，開啟
[本機工具箱](http://127.0.0.1:8000/)。靜態網站需一併部署 Worker 腳本與
`.wasm`，建議回傳 `application/wasm`。下載的程式在瀏覽器內執行，選取的檔案與密碼留在本機。
專案已包含可部署的 WASM，使用者無需安裝 Rust。

## 各步驟在哪裡執行

| 工作 | 執行位置與實作 | 選擇原因 |
| --- | --- | --- |
| 解鎖、無損壓縮、合併、頁面重排 | 獨立 Worker 裡的 QPDF 12.4.2（C++／WASM） | 沿用成熟的 PDF 解析、加密、物件複製與壓縮能力，免去頁面渲染 |
| 預覽、轉圖片、點陣壓縮、遮蔽 | PDF.js 的解析 Worker、瀏覽器 Canvas、匯出 Worker | 讓瀏覽器繪製字型和遮蔽，匯出端每次只請求一頁 |
| 旋轉、分割、圖片轉 PDF、一般浮水印 | 匯出 Worker 裡的 pdf-lib 1.17.1 | 多區間分割只解析一次原稿，浮水印按頁面尺寸重用圖層 |
| ZIP、遮蔽後的像素 | Rust／WASM 處理 CRC-32 與 RGBA 轉 RGB，瀏覽器 CompressionStream 處理無損 Deflate | 固定 256 KiB 工作區，不需把整份文件複製到 Rust |
| 影片 | 既有 FFmpeg Worker | 優先用 WORKERFS 掛載檔案，核心不支援掛載時才讀入整份檔案。輸入或輸出達 128 MiB 時任務結束即釋放引擎 |

每個 PDF 匯出工作都會啟動新的 Worker。執行中若再送出另一項匯出，介面會請使用者稍後再試。
成功、錯誤或取消時都會終止該 Worker。解鎖、壓縮和轉圖片有取消按鈕。
QPDF 的輸入用唯讀 [WORKERFS](https://emscripten.org/docs/api_reference/Filesystem-API.html#workerfs)
掛載，輸出從標準輸出每 1 MiB 封裝成 Blob，避開大型連續輸出緩衝區。解鎖以暫存密碼檔
搭配 `--password-file` 與 `--decrypt`，密碼不進入命令列，工作結束即移除暫存檔。

無損模式使用 [QPDF 壓縮選項](https://qpdf.readthedocs.io/en/stable/cli.html#optimizing-file-size)
`--object-streams=generate --compress-streams=y --recompress-flate --compression-level=9`。
它會保留既有文字與圖片品質，不做 OCR。結果若未比原檔小，介面會提示保留原檔。
若需要大幅縮小掃描圖片，可改用點陣模式。請妥善保留已簽章的原件。

## 記憶體界線

- 超過 8 MiB 的 PDF 預覽以 1 MiB 為範圍讀取單位，停用預先載入。PDF.js 仍可能請求多個連續區塊，並保留解析快取。分割與頁面管理僅在縮圖接近畫面時繪製，離開時清空畫布。
- 轉圖片、點陣壓縮及遮蔽的單頁畫布上限為 800 萬像素，單邊最多 4096 像素。超出時降低像素密度，輸出的 PDF 保留頁面實體尺寸。圖片轉 PDF 維持原圖像素尺寸。
- 手動遮蔽時，先畫浮水印再畫黑色遮蔽。只有不透明的最終像素會送入新的影像 PDF，無法還原原稿的文字層、表單或附件。仍須確認遮蔽範圍完整。
- ZIP 採用 STORE，分割結果和圖檔以 Blob 組合。輸出小於 4 GiB，最多 65,534 個項目，超出時請分批。最終下載的 Blob 仍占用瀏覽器資源。
- 旋轉、分割及一般浮水印仍由 pdf-lib 在 Worker 讀入整份 PDF，儲存時也會產生完整輸出。旋轉匯出前會釋放已完成預覽的大型文件，保留畫面，在切換角度或頁碼時再載入。QPDF 仍需解析物件及解壓縮資料，影片輸出仍在 FFmpeg 的記憶體檔案系統中產生。實際可處理大小隨檔案內容與裝置而變。

## Rust 建置與測試

```sh
rustup target add wasm32-unknown-unknown
./rust/build.sh
node --test tests/*.test.mjs
```

使用 rustc 1.93.0 和 Node.js 24 驗證。Rust 程式碼與建置腳本在
[`rust/`](../rust/)，無需 npm、Cargo 套件或 wasm-bindgen。QPDF 與 pdf-lib
的版本、原始碼與授權見[第三方聲明](../THIRD_PARTY_NOTICES.md)。
若更新 QPDF，請重跑實際 WASM 測試，特別檢查 WORKERFS、標準輸出、錯誤密碼與進度訊息。

## 本機測量

以下使用 Apple Silicon Mac、Headless Chromium 151 及合成資料。時間會受瀏覽器版本、快取及檔案結構影響。

| 檢查 | 結果 |
| --- | --- |
| ZIP 封裝 | 每次以 32 個 1 MiB 的 Uint8Array 產生 STORE ZIP，兩種實作交錯執行，預熱一次後取七次中位數。JSZip 3.10.1 為 216 ms，新版 Blob 組合與 Rust CRC 為 34.2 ms。兩者輸出皆為 33,557,506 位元組。計時不含首次載入、PDF 解析、頁面轉換或下載 |
| 文字壓縮 | 四頁含中英文字、連結與表單的測試 PDF 從 62,069 降至 37,350 位元組。比對全部頁面文字、欄位值、連結及首頁渲染結果 |
| 大型附件 | 旋轉含 96 MiB 隨機附件的四頁文件，瀏覽器記憶體峰值增量中位數從約 647 MiB 降至 369 MiB。選檔到產生下載檔案的時間從 541 ms 增至 679 ms，包含首次預覽。旋轉後附件的 SHA-256 與原始值相同 |
| 長文件 | 300 頁文件在 1280 × 900 視窗中，頁面管理開頭與末尾分別保留 9 張、12 張縮圖 |

旋轉測試交錯比對原版與新版，各執行三次，每次重新啟動瀏覽器。從選檔前到建立下載 Blob 後
250 ms，約每 40 ms 取樣一次各瀏覽器行程的常駐記憶體（RSS）總和，取最高值減去選檔前的用量。
這個估計值可能重複計入共享記憶體，或漏掉短暫的峰值。計時不含寫入磁碟，結果僅代表此測試環境。

小型互動、排序、座標換算與 Canvas 繪製留在 JavaScript。後續若要把更多工作移入 Rust，
建議先量測大量 PNG 輸入時的解碼與記憶體峰值，並計入跨 WASM 邊界的複製成本。
