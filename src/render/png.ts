import type { Canvas } from "@napi-rs/canvas";

/**
 * zlib compression level for every rendered PNG.
 * Level 1 is lossless and roughly 2x faster than the library default (level 6),
 * which is by far the dominant cost of every render.
 */
export const PNG_COMPRESSION_LEVEL = 1;

const PNG_ENCODE_OPTIONS = { compressionLevel: PNG_COMPRESSION_LEVEL } as const;

/**
 * Synchronous lossless PNG encode. Used by sync renderer APIs and asset scripts.
 * Prefer `encodePngAsync` on the bot hot path so compression does not block the event loop.
 */
export function encodePng(canvas: Canvas): Buffer {
  return canvas.toBuffer("image/png", PNG_ENCODE_OPTIONS);
}

/**
 * Asynchronous lossless PNG encode. The canvas must not be drawn to until this resolves.
 */
export function encodePngAsync(canvas: Canvas): Promise<Buffer> {
  return canvas.encode("png", PNG_ENCODE_OPTIONS);
}
