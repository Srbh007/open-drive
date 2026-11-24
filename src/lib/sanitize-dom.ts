// Purpose: make HTML rendered from an uploaded document inert — no scripts, frames, event handlers, script URLs or page-wide CSS.

const DROP_ELEMENTS = 'script, iframe, frame, frameset, object, embed, applet, base, meta, link, form, portal'
/** docx-preview's default render class: every selector it writes starts with `.docx…` or `<tag>.docx…`. */
const SCOPED_SELECTOR = /^\s*(?:[a-z][a-z0-9]*)?\.docx(?:[-_][\w-]*)?(?![\w-])/i
/** Declarations allowed on the library's `:root` numbering rule (counter resets and its own variables only). */
const ROOT_PROPERTY = /^(counter-reset|--docx-)/
const ESCAPING_POSITION = /^(fixed|sticky)$/i
const SAFE_URL = /^(https?:|mailto:|#)/i
const URL_ATTRIBUTES = ['href', 'src', 'xlink:href', 'action', 'formaction', 'srcdoc', 'data']

/** True when every comma-separated selector targets docx-preview's own elements, so the rule cannot reach the app. */
function isScopedSelector(selectorText: string): boolean {
  return selectorText.split(',').every((part) => SCOPED_SELECTOR.test(part))
}

/** True for the library's `:root { counter-reset … }` rule (numbering with inWrapper: false) and nothing broader. */
function isRootCounterRule(rule: CSSStyleRule): boolean {
  if (rule.selectorText.trim() !== ':root') return false
  return Array.from(rule.style).every((prop) => ROOT_PROPERTY.test(prop))
}

/**
 * Rewrites a <style> to keep only rules scoped to the rendered document. docx-preview builds these from style
 * names, fonts and numbering text inside the .docx without escaping, so a crafted document can close a rule and
 * restyle the whole app (hide the UI, overlay fake buttons). Re-parsing with the CSSOM and keeping only plain rules
 * whose selectors start with the library's `.docx` class keeps its layout and drops anything aimed elsewhere;
 * @font-face, @import and @media are dropped too (an embedded font could reuse an app font name). Returns rules removed.
 */
function scopeStyleElement(el: Element): number {
  if (typeof CSSStyleSheet === 'undefined' || typeof CSSStyleRule === 'undefined') {
    el.remove()
    return 1
  }
  const sheet = new CSSStyleSheet()
  try {
    sheet.replaceSync(el.textContent ?? '')
  } catch {
    el.remove()
    return 1
  }
  let dropped = 0
  const kept: string[] = []
  for (const rule of Array.from(sheet.cssRules)) {
    if (!(rule instanceof CSSStyleRule) || !(isScopedSelector(rule.selectorText) || isRootCounterRule(rule))) {
      dropped++
      continue
    }
    // CSS nesting (`.docx { body:has(&) {…} }`) would escape the selector check; docx-preview never nests, so drop it.
    if ('cssRules' in rule && rule.cssRules instanceof CSSRuleList && rule.cssRules.length > 0) {
      dropped++
      continue
    }
    // A scoped rule could still pin an element over the app; documents never need fixed or sticky positioning.
    if (ESCAPING_POSITION.test(rule.style.getPropertyValue('position').trim())) rule.style.removeProperty('position')
    // Rebuilt from the checked selector and top-level declarations only, so nothing unchecked survives in cssText.
    kept.push(`${rule.selectorText}{${rule.style.cssText}}`)
  }
  el.textContent = kept.join('\n')
  return dropped
}

/** Strips anything executable from a rendered subtree, in place. Returns the number of nodes/attributes removed. */
export function sanitizeRenderedDom(root: Element): number {
  let removed = 0
  root.querySelectorAll('style').forEach((el) => {
    removed += scopeStyleElement(el)
  })
  root.querySelectorAll(DROP_ELEMENTS).forEach((el) => {
    el.remove()
    removed++
  })
  root.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name)
        removed++
      } else if (URL_ATTRIBUTES.includes(name)) {
        const value = attr.value.trim()
        // Images may keep blob:/data:image URLs the renderer creates for embedded pictures.
        const isImageData = el.tagName === 'IMG' && name === 'src' && /^(blob:|data:image\/)/i.test(value)
        if (!isImageData && !SAFE_URL.test(value)) {
          el.removeAttribute(attr.name)
          removed++
        }
      }
    }
    if (el.tagName === 'A') {
      el.setAttribute('rel', 'noopener noreferrer nofollow')
      el.setAttribute('target', '_blank')
    }
  })
  return removed
}
