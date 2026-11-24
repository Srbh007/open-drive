// Purpose: <style> blocks from rendered documents keep only docx-scoped rules (OD-136 B8).
import { describe, expect, it } from 'vitest'
import { sanitizeRenderedDom } from './sanitize-dom'

const run = (html: string) => {
  const root = document.createElement('div')
  root.innerHTML = html
  sanitizeRenderedDom(root)
  return root
}

describe('sanitizeRenderedDom styles', () => {
  it('keeps .docx rules and drops body rules', () => {
    const css = run('<style>.docx_x{color:red} body{display:none}</style>').querySelector('style')?.textContent ?? ''
    expect(css).toContain('.docx_x')
    expect(css).not.toContain('body')
  })

  it('drops @font-face, @import and @media', () => {
    const css = run('<style>@import url(x.css); @font-face{font-family:a;src:url(x)} @media print{.docx_a{color:red}} .docx_ok{color:blue}</style>').querySelector('style')?.textContent ?? ''
    expect(css).toContain('.docx_ok')
    expect(css).not.toMatch(/@import|@font-face|@media|docx_a/)
  })

  it('keeps :root counter-reset and --docx-* but not other :root declarations', () => {
    const css = run('<style>:root{counter-reset:a 0;--docx-x:1} :root{display:none}</style>').querySelector('style')?.textContent ?? ''
    expect(css).toContain('counter-reset')
    expect(css).toContain('--docx-x')
    expect(css).not.toContain('display')
  })

  it('drops rules with nested rules (CSS nesting cannot smuggle a body rule)', () => {
    // If jsdom does not parse nesting the whole rule may vanish or flatten; either way nothing escaping survives.
    const a = run('<style>.docx-x { body:has(&) { display:none } }</style>').querySelector('style')?.textContent ?? ''
    expect(a).not.toContain('body')
    expect(a).not.toContain('display')
    const b = run('<style>.docx { & p { position: fixed } }</style>').querySelector('style')?.textContent ?? ''
    expect(b).not.toContain('fixed')
  })

  it('removes <link> and position:fixed', () => {
    const root = run('<link rel="stylesheet" href="https://x/y.css"><style>.docx_a{position:fixed;color:red}</style>')
    expect(root.querySelector('link')).toBeNull()
    const css = root.querySelector('style')?.textContent ?? ''
    expect(css).toContain('color')
    expect(css).not.toContain('fixed')
  })
})
