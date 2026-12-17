//! Single-threaded worker kernels. No allocator, imports, or per-file heap.
//! Build with ./rust/build.sh. The caller fills scratch before each call.
#![no_std]

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

const CAPACITY: usize = 256 * 1024;
static mut BLOCK: [u8; CAPACITY] = [0; CAPACITY];

#[no_mangle]
pub extern "C" fn scratch() -> *mut u8 {
    core::ptr::addr_of_mut!(BLOCK).cast()
}

#[no_mangle]
pub extern "C" fn capacity() -> usize {
    CAPACITY
}

// Reflected IEEE CRC-32, slicing by 8. Each column advances the previous
// remainder by one byte, so eight lookups can be issued independently.
const fn tables() -> [[u32; 256]; 8] {
    let mut result = [[0; 256]; 8];
    let mut i = 0;
    while i < 256 {
        let mut crc = i as u32;
        let mut col = 0;
        while col < 8 {
            let mut j = 0;
            while j < 8 {
                crc = if crc & 1 == 0 {
                    crc >> 1
                } else {
                    (crc >> 1) ^ 0xedb88320
                };
                j += 1;
            }
            result[col][i] = crc;
            col += 1;
        }
        i += 1;
    }
    result
}

static TABLE: [[u32; 256]; 8] = tables();

#[no_mangle]
pub extern "C" fn crc32(previous: u32, len: usize) -> u32 {
    assert!(len <= CAPACITY);
    // SAFETY: a worker instance runs synchronously without shared memory or
    // callbacks into JS. BLOCK is initialized and len is bounded above.
    let bytes = unsafe { core::slice::from_raw_parts(scratch(), len) };
    let mut crc = !previous;
    let mut chunks = bytes.chunks_exact(8);
    for b in &mut chunks {
        let a = crc.to_le_bytes();
        crc = TABLE[7][(a[0] ^ b[0]) as usize]
            ^ TABLE[6][(a[1] ^ b[1]) as usize]
            ^ TABLE[5][(a[2] ^ b[2]) as usize]
            ^ TABLE[4][(a[3] ^ b[3]) as usize]
            ^ TABLE[3][b[4] as usize]
            ^ TABLE[2][b[5] as usize]
            ^ TABLE[1][b[6] as usize]
            ^ TABLE[0][b[7] as usize];
    }
    for &b in chunks.remainder() {
        crc = (crc >> 8) ^ TABLE[0][(crc as u8 ^ b) as usize];
    }
    !crc
}

// Opaque canvas pixels, packed in place for lossless PDF /DeviceRGB streams.
// Reject unexpected transparency instead of exposing hidden RGB channels.
#[no_mangle]
pub extern "C" fn pack_rgb(len: usize) -> usize {
    assert!(len <= CAPACITY && len % 4 == 0);
    // SAFETY: same exclusive, synchronous access as crc32.
    let bytes = unsafe { core::slice::from_raw_parts_mut(scratch(), len) };
    let mut out = 0;
    for i in (0..len).step_by(4) {
        if bytes[i + 3] != 255 {
            return 0;
        }
        bytes[out] = bytes[i];
        bytes[out + 1] = bytes[i + 1];
        bytes[out + 2] = bytes[i + 2];
        out += 3;
    }
    out
}
