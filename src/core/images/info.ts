/**
 * The type and pixel size of an image, read from the first bytes of the file. Word needs both
 * to place a picture, and checking the bytes also makes sure a "picture" really is one.
 */

export type ImageType = 'png' | 'jpg' | 'gif' | 'webp'

export interface ImageInfo {
  type: ImageType
  width: number
  height: number
}

const MIME: Record<ImageType, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp'
}

export const mimeOf = (t: ImageType): string => MIME[t]

/** the file extension for an image type */
export const extOf = (t: ImageType): string => t

const u16be = (b: Uint8Array, i: number): number => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0)
const u16le = (b: Uint8Array, i: number): number => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8)
const u24le = (b: Uint8Array, i: number): number => u16le(b, i) | ((b[i + 2] ?? 0) << 16)
const u32be = (b: Uint8Array, i: number): number => u16be(b, i) * 65536 + u16be(b, i + 2)
const ascii = (b: Uint8Array, i: number, n: number): string =>
  String.fromCharCode(...b.subarray(i, i + n))

function jpegSize(b: Uint8Array): { width: number; height: number } | null {
  let i = 2
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null
    const marker = b[i + 1] as number
    // fill bytes between markers
    if (marker === 0xff) {
      i++
      continue
    }
    // markers without a length
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2
      continue
    }
    const len = u16be(b, i + 2)
    if (len < 2) return null
    // start of frame (every kind except the DHT, JPG and DAC markers in the same range)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return { height: u16be(b, i + 5), width: u16be(b, i + 7) }
    i += 2 + len
  }
  return null
}

function webpSize(b: Uint8Array): { width: number; height: number } | null {
  const kind = ascii(b, 12, 4)
  if (kind === 'VP8X') return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 }
  if (kind === 'VP8 ') return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff }
  if (kind === 'VP8L') {
    const bits = (b[21] ?? 0) | ((b[22] ?? 0) << 8) | ((b[23] ?? 0) << 16) | ((b[24] ?? 0) << 24)
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
  }
  return null
}

/** The image's type and size, or null if the bytes are not a PNG, JPEG, GIF or WebP image. */
export function imageInfo(b: Uint8Array): ImageInfo | null {
  let size: { width: number; height: number } | null = null
  let type: ImageType | null = null
  if (b.length >= 24 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') {
    type = 'png'
    size = { width: u32be(b, 16), height: u32be(b, 20) }
  } else if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    type = 'jpg'
    size = jpegSize(b)
  } else if (b.length >= 10 && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a')) {
    type = 'gif'
    size = { width: u16le(b, 6), height: u16le(b, 8) }
  } else if (b.length >= 30 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') {
    type = 'webp'
    size = webpSize(b)
  }
  if (!type || !size || size.width < 1 || size.height < 1) return null
  return { type, ...size }
}

/** The display size for a picture that must fit `maxWidth`, keeping its shape. */
export function fitWidth(
  info: { width: number; height: number },
  maxWidth: number
): { width: number; height: number } {
  if (info.width <= maxWidth) return { width: info.width, height: info.height }
  return { width: maxWidth, height: Math.max(1, Math.round((info.height * maxWidth) / info.width)) }
}
