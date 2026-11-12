// Purpose: pure colour maths (WCAG contrast, readable text colour) shared by the server theme check and the
// Appearance preview, so both agree on what is readable.

const BLACK = '#000000'
const WHITE = '#FFFFFF'

function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

/** WCAG contrast ratio between two #RRGGBB colours (1–21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** Black or white, whichever reads better on the colour (e.g. button text on the primary colour). */
export function onColor(hex: string): string {
  return contrast(hex, BLACK) >= contrast(hex, WHITE) ? BLACK : WHITE
}

export const isHexColor = (value: string): boolean => /^#[0-9a-fA-F]{6}$/.test(value)
