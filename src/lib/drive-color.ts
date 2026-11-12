// Purpose: Drive colours are token names ('drive-1'…'drive-8') defined in globals.css.
export function driveColor(token: string): string {
  return `var(--${token})`
}
