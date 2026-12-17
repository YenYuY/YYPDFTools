# Third-party notices

## IMG.LY Background Removal

The optional image background-removal feature dynamically loads
[`@imgly/background-removal` 1.7.0](https://github.com/imgly/background-removal-js)
and its ONNX Runtime Web assets only when a user processes an image.

Copyright © IMG.LY GmbH and contributors. The package is available under the
[GNU Affero General Public License, version 3](https://github.com/imgly/background-removal-js/blob/main/LICENSE.md).
The unmodified upstream source is available from the linked repository.

Images selected by users remain in their browser. The browser downloads the
runtime and model assets, but image data is not sent to IMG.LY or this site's
hosting server.

## ffmpeg.wasm

The video converter, compressor, and trimmer include the unmodified UMD wrapper
from [`@ffmpeg/ffmpeg` 0.12.15](https://github.com/ffmpegwasm/ffmpeg.wasm)
under the MIT License. The tools download the single-thread
[`@ffmpeg/core` 0.12.10](https://www.npmjs.com/package/@ffmpeg/core) runtime
on first use. That core package is distributed under GPL-2.0-or-later and
contains FFmpeg plus enabled codec libraries.

The upstream source and build instructions are available from the linked
ffmpeg.wasm repository. Input files are mounted read-only with WORKERFS when
available. Temporary files and mounts stay in the browser and are cleaned up
after each job.

## QPDF WebAssembly

The files in `vendor/qpdf/` include the unmodified `dist/qpdf.js` and
`dist/qpdf.wasm` from
[`@soulehshaikh99/qpdf-wasm` 0.4.1](https://www.npmjs.com/package/@soulehshaikh99/qpdf-wasm/v/0.4.1)
([build sources](https://github.com/soulehshaikh99/qpdf-wasm)).
The wrapper is distributed under the [ISC license](vendor/qpdf/LICENSE).
[QPDF 12.4.2](https://github.com/qpdf/qpdf/tree/v12.4.2) is distributed under
[Apache-2.0](vendor/qpdf/LICENSE-qpdf.txt). See the
[QPDF notices](vendor/qpdf/NOTICE-qpdf.md) for copyrights and acknowledgments.

The build includes [Emscripten](vendor/qpdf/LICENSE-emscripten),
[zlib](vendor/qpdf/LICENSE-zlib), and
[libjpeg-turbo](vendor/qpdf/LICENSE-libjpeg-turbo.md).
This software is based in part on the work of the
[Independent JPEG Group](vendor/qpdf/README.ijg).

## pdf-lib

The unmodified UMD distribution of
[pdf-lib 1.17.1](https://github.com/Hopding/pdf-lib/tree/v1.17.1) is served
from this site for the split, rotation, image-to-PDF and watermark workers.
See the [MIT license](vendor/pdf-lib/LICENSE.md).
