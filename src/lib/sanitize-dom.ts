// Purpose: make HTML rendered from an uploaded document inert — no scripts, frames, event handlers or script URLs.

const DROP_ELEMENTS = 'script, iframe, frame, frameset, object, embed, applet, base, meta, link[rel="import"], form, portal'
const SAFE_URL = /^(https?:|mailto:|#)/i
const URL_ATTRIBUTES = ['href', 'src', 'xlink:href', 'action', 'formaction', 'srcdoc', 'data']

/** Strips anything executable from a rendered subtree, in place. Returns the number of nodes/attributes removed. */
export function sanitizeRenderedDom(root: Element): number {
  let removed = 0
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
