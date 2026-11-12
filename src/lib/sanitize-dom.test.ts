// Purpose: the docx preview can never run script from an uploaded document (frontend review finding 1).
import { describe, expect, it } from 'vitest'
import { sanitizeRenderedDom } from './sanitize-dom'

describe('sanitizeRenderedDom', () => {
  it('removes frames, scripts, handlers and script URLs but keeps safe content', () => {
    const root = document.createElement('div')
    root.innerHTML = [
      '<p onclick="alert(1)">Hello <a href="javascript:alert(document.cookie)">bad</a> <a href="https://example.com">ok</a></p>',
      '<iframe srcdoc="<script>parent.fetch(\'/x\')</script>"></iframe>',
      '<script>alert(1)</script><object data="x.swf"></object>',
      '<img src="blob:http://localhost/abc"><img src="javascript:alert(1)"><svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>',
    ].join('')
    sanitizeRenderedDom(root)
    expect(root.querySelector('iframe, script, object')).toBeNull()
    expect(root.querySelector('[onclick]')).toBeNull()
    const links = Array.from(root.querySelectorAll('a'))
    expect(links.map((a) => a.getAttribute('href'))).toEqual([null, 'https://example.com', null])
    expect(links[1].getAttribute('rel')).toContain('noopener')
    const imgs = Array.from(root.querySelectorAll('img'))
    expect(imgs.map((i) => i.getAttribute('src'))).toEqual(['blob:http://localhost/abc', null])
    expect(root.textContent).toContain('Hello')
  })
})
