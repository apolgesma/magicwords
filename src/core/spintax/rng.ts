/** Small seeded PRNG (mulberry32) so spins are repeatable. */
export interface Rng {
  /** float in [0, 1) */
  next(): number
  /** integer in [0, max) */
  int(max: number): number
}

function hashSeed(seed: number | string): number {
  if (typeof seed === 'number' && Number.isInteger(seed)) return seed >>> 0
  // a fraction such as Math.random() would truncate to 0 above, so every seed gave the same spin
  if (typeof seed === 'number') seed = String(seed)
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export function createRng(seed: number | string = Date.now()): Rng {
  let a = hashSeed(seed)
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return { next, int: (max) => Math.floor(next() * max) }
}
