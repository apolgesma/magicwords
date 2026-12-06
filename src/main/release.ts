/**
 * Switches for when MagicWords is sold. Both are off for personal use.
 *
 * - licensing: ask for a licence key and check it with `LICENCE_PROVIDER` (licence.ts).
 * - updates:   check for and install new versions with electron-updater (updates.ts). Also needs a
 *              `publish` section in electron-builder.yml so the installer knows where to look.
 */
export const RELEASE = {
  licensing: false,
  updates: false
} as const
