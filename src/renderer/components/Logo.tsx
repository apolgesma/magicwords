import type { ReactElement } from 'react'
import iconUrl from '../../../build/icon.svg'

/** The MagicWords icon: spin braces around a sparkle. Same drawing as the app icon. */
export function Logo({ size = 64 }: { size?: number }): ReactElement {
  return <img src={iconUrl} width={size} height={size} alt="" className="logo" />
}
