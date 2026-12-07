/** "Help" + "aid" -> "Aid", "HELP" + "aid" -> "AID", "help" + "Aid" -> "Aid" (left alone). */
export function matchCase(original: string, alt: string): string {
  const letters = original.replace(/[^\p{L}]/gu, '')
  if (
    letters.length > 1 &&
    letters === letters.toUpperCase() &&
    letters !== letters.toLowerCase()
  ) {
    return alt.toUpperCase()
  }
  const first = original.match(/\p{L}/u)?.[0]
  if (first && first === first.toUpperCase() && first !== first.toLowerCase()) {
    const idx = alt.search(/\p{L}/u)
    if (idx >= 0) return alt.slice(0, idx) + alt.charAt(idx).toUpperCase() + alt.slice(idx + 1)
  }
  return alt
}
