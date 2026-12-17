# 3Y Toolbox (YYPDFTools)

<p align="center">
  <strong>A privacy-first PDF, image, and video toolbox that runs entirely in your browser</strong>
</p>

<p align="center">
  <a href="README.md">繁體中文</a> ｜ English ｜ <a href="README.ja.md">日本語</a>
</p>

<p align="center">
  <img alt="Frontend only" src="https://img.shields.io/badge/architecture-frontend_only-2563eb">
  <img alt="No file uploads" src="https://img.shields.io/badge/privacy-no_file_uploads-16803c">
  <img alt="Three languages" src="https://img.shields.io/badge/UI-ZH・EN・JA-7c3aed">
</p>

**[Open 3Y Toolbox](https://yenyuy.github.io/YYPDFTools/)** · Use it in your browser without installing anything.

![3Y Toolbox English desktop home screen](docs/images/yyypdftools-desktop-en.jpg)

## Overview

3Y Toolbox is a single-page collection of PDF, image, and video utilities. Selected files remain on the user's device: conversion, merging, compression, trimming, and output generation are performed by JavaScript and WebAssembly inside the browser, with no file upload to a backend server.

It works well for quick everyday document tasks and can be deployed as a static site. The interface supports Traditional Chinese, English, and Japanese, and automatically follows the operating system's light or dark color preference.

## Features

| Tool | What it does | Output |
| --- | --- | --- |
| PDF to Image | Converts every PDF page to JPG or PNG | ZIP |
| Images to PDF | Combines multiple JPG/PNG images into one document | PDF |
| Merge PDF | Combines PDFs with drag-to-reorder support | PDF |
| Organize PDF | Preview, reorder, or delete pages, with options to undo edits or restore the original pages | PDF |
| Split PDF | Simple two-part or page-by-page splitting, plus page previews and custom multi-range outputs | PDF or ZIP |
| Compress PDF | Keep searchable text with lossless compression, or rasterize scans at a selected quality | PDF |
| Unlock PDF | Use a known password to remove encryption with QPDF while preserving text, links and forms | PDF |
| Rotate PDF | Preview rotation page by page and rotate every page clockwise by 90°, 180°, or 270° | PDF |
| PDF Watermark | Customize the text style, angle, and layout, preview page by page, apply to all or selected pages, and redact content using black rectangles or a brush | PDF |
| HEIC to JPG | Converts one or more HEIC/HEIF photos to JPG | JPG |
| Remove Background | Runs local AI removal, then provides erase and restore brushes for refinement | Transparent PNG |
| Video Converter | Converts video to MP4, WebM, MOV, MKV, AVI, TS, GIF, or common audio formats | Video, GIF, or audio |
| Video Compressor | Compresses with quality, resolution, and H.264/H.265/VP9 controls | MP4 or WebM |
| Video Trimmer | Previews a video and extracts a precise time range | MP4 |

PDF watermarks support sans-serif, serif, and monospace fonts, using fonts on your device to render Chinese, Japanese, and other text. Repeated layouts have adjustable spacing, and watermarks can apply to all or selected pages. Without redaction marks, the watermark is added as an image overlay, preserving the original selectable and searchable text. All processing is performed locally.

The page preview starts in Browse mode. Switch to a black rectangle or brush to manually redact sensitive content with a mouse or touch, and adjust the brush size. Marks remain on their pages when navigating or switching modes and apply until cleared, with undo and clear available for each page. If any page has redaction marks, downloading renders the watermark first and opaque black masks last, rasterizes every page, and creates a new PDF. Source text layers, annotation and form objects, attachments, and metadata are not copied; text in the output can no longer be selected or searched.

Interface highlights:

- Instant Traditional Chinese, English, and Japanese switching
- Drag-and-drop and file-picker input
- Automatic light and dark themes
- Progress indicators, success notifications, and recovery-focused errors
- Visible keyboard focus, semantic tabs, and live status announcements
- Desktop tool areas expand with wide windows, with responsive mobile layouts

## Privacy and Processing Model

All file content is processed in the current browser tab. The project has no upload API and requires no account.

The first visit uses an internet connection to load frontend libraries from CDNs. An offline deployment also needs local copies of the assets loaded on demand, including the PDF.js worker, the background removal model, and the FFmpeg WebAssembly core.

The background removal tool downloads an AI model of about 40 MB on first use. The browser caches the model, and the image itself is never sent to the model host or another server.

The video tools download an FFmpeg WebAssembly core of about 32 MB on the first job. The browser mounts the original video read-only when possible and cleans up mounts and temporary files after processing.

> [!IMPORTANT]
> Unlocking and lossless compression run locally in a Web Worker. A password is used only for the current unlock operation. If lossless compression cannot reduce the size, keep the original. No new file is downloaded. Scans without text remain images. Rasterization removes selectable text. Rewriting a PDF may invalidate digital signatures.

## How to Use

1. Open the toolbox and pick a tool from the tools menu.
2. Click the file selection area or drag files onto it.
3. Configure the format, page range, image quality, password, or rotation angle when applicable.
4. Start processing. When it finishes, download the result. The browser also previews supported formats.

### Organize PDF

1. Drag thumbnails to reorder pages, or use **Move earlier** and **Move later** with touch or a keyboard.
2. Select a thumbnail to preview the page, or choose **Enlarge preview** to open the dialog. You can move or delete the current page in either preview.
3. Use **Undo** or **Restore original pages** to revise your edits. Keep at least one page.
4. Choose **Download edited PDF** to save a new copy in the current page order. For example, `report.pdf` becomes `organized_report.pdf`. Existing selectable text remains selectable and searchable.

### Split and rotate PDFs

- In **Split PDF**, use Advanced mode and its thumbnails to confirm the page range for each output PDF. Ranges must not overlap. Only assigned pages are exported. Multiple PDFs download as a ZIP archive.
- In **Rotate PDF**, choose 90°, 180°, or 270° clockwise and switch between pages to inspect the result. Downloading applies the selected angle to the entire PDF.

### Background removal and watermark editors

The background removal and PDF watermark editors can expand or collapse; press Esc to leave the expanded view. Fit-to-window is 100%: use +/− or Ctrl/⌘ and the mouse wheel to zoom between 50% and 800%, and drag in Browse/Hand mode to pan. Zooming and panning do not change output dimensions or redaction positions.

The PDF editor uses a compact floating toolbar on the left, with brush width and editing help in the settings panel to keep the preview larger in short windows or scaled desktop displays.

For repeated watermarks, spacing from 0–240 pt controls pattern density. Angled patterns repeat along the text direction and extend to page edges, where some letters may be cropped. Preview and export use the same layout.

## Technology

- HTML, CSS, and vanilla JavaScript
- [Tailwind CSS](https://tailwindcss.com/) via CDN
- [PDF.js](https://mozilla.github.io/pdf.js/) for reading and rendering PDF pages
- [pdf-lib](https://pdf-lib.js.org/) for splitting, rotation, image import and watermarking
- [QPDF WASM](https://github.com/soulehshaikh99/qpdf-wasm) for unlocking, lossless compression, merging and reordering
- [Rust/WASM](docs/pdf-processing.md) for incremental ZIP CRC-32 and RGB packing after redaction
- [FileSaver.js](https://github.com/eligrey/FileSaver.js/) for saving generated files
- [heic-to](https://github.com/hoppergee/heic-to) for HEIC/HEIF conversion
- [IMG.LY background-removal](https://github.com/imgly/background-removal-js) for in-browser ONNX Runtime Web and WebAssembly background removal (AGPL-3.0)
- [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm) for in-browser video conversion, compression, and trimming

Licenses and upstream source code are listed in the [third-party notices](THIRD_PARTY_NOTICES.md).

## Project Structure

```text
YYPDFTools/
├── index.html                 # Main application and default entry point
├── canvas-view-core.js        # Shared preview fit, zoom, and pan helpers
├── editor-focus.js            # Shared editor expand and collapse behavior
├── editor-focus.css           # Expanded editor styles
├── pdf-split.js               # PDF split interface, thumbnails, and export
├── pdf-split-core.js          # Page range validation and grouping
├── pdf-rotate.js              # PDF rotation, live preview, and export
├── pdf-rotate.css             # PDF rotation workspace styles
├── pdf-tools.js               # Compression, unlock, merge and conversion UI
├── pdf-jobs.js                # Worker lifecycle and PDF.js range reads
├── pdf-worker.js              # PDF exports and QPDF WASM
├── pdf-thumbnails.js          # Visible thumbnails and canvas cleanup
├── pdf-output.js              # Chunked ZIP and image PDF assembly
├── rust/                      # Rust source, build script and WASM
├── vendor/qpdf/               # QPDF WASM and notices
├── vendor/pdf-lib/            # pdf-lib and license
├── pdf-watermark.js           # PDF watermark controller and live preview
├── pdf-watermark-core.js      # Watermark settings, layout, and PDF geometry helpers
├── pdf-organize.js            # PDF page management, thumbnails, and enlarged preview
├── pdf-organize-core.js       # Page ordering, deletion, and export mapping logic
├── pdf-organize.css           # Page management workspace styles
├── pdf-redaction-core.js      # Manual redaction coordinates, brushes, and raster painting helpers
├── pdf-watermark.css          # Watermark workspace styles
├── background-removal.js     # Automatic removal and manual editor
├── background-removal-core.js # Testable editor utility functions
├── background-removal.css    # Background-removal workspace styles
├── video-tools.js            # Shared FFmpeg engine and three video tools
├── video-tools-core.js       # Testable video command and formatting helpers
├── video-tools.css           # Video workspace styles
├── vendor/ffmpeg/            # Locally hosted ffmpeg.wasm JavaScript wrapper
├── tests/                    # Browser-tool unit tests
├── PRODUCT.md                 # Product direction and design principles
├── README.md                  # Traditional Chinese (GitHub default)
├── README.en.md               # English
├── README.ja.md               # Japanese
└── docs/images/
    ├── yyypdftools-desktop-zh-tw.jpg # Traditional Chinese desktop screenshot
    ├── yyypdftools-desktop-en.jpg    # English desktop screenshot
    └── yyypdftools-desktop-ja.jpg    # Japanese desktop screenshot
```

## Browser Requirements and Limitations

- The latest Chrome, Edge, Firefox, or Safari is recommended.
- Large or high-resolution PDFs can consume significant memory. If the browser closes the tab, process fewer pages or work in smaller batches.
- Serve the project over HTTP or HTTPS, including workers and .wasm files. Unlocking requires a known password and a QPDF-supported encryption method. ZIP output must be under 4 GiB.
- Rasterized compression is most useful for scanned PDFs and may not reduce text-heavy documents.
- HEIC support depends on browser and decoder compatibility.
- Automatic background removal requires a modern browser with WebAssembly support and downloads its AI model on first use.
- Video processing requires WebAssembly and is generally slower than native FFmpeg. Large files use significant memory; files below 750 MB are recommended.
- The trimmer requires a source format the browser can preview; MP4, WebM, or MOV is recommended.

## Contributing

Issues and pull requests are welcome. When changing features, please verify all three languages, light and dark themes, keyboard behavior, and both desktop and mobile layouts.

Run the tests from the project directory with Node.js 22 or later.

```sh
node --test tests/*.test.mjs
```

---

If you find this project useful, consider giving it a ⭐ on GitHub.
