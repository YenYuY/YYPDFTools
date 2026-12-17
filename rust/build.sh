#!/bin/sh
set -eu
cd "$(dirname "$0")"
rustc --edition=2021 --target wasm32-unknown-unknown --crate-type=cdylib \
    -C opt-level=3 -C panic=abort -C strip=symbols -C link-arg=-zstack-size=65536 \
    pdf_kernels.rs -o pdf_kernels.wasm
