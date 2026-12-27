// Copy text, with the older selection route for when the browser refuses the clipboard API.
export async function copyText(text, { clipboard = globalThis.navigator?.clipboard, doc = globalThis.document } = {}) {
  try {
    await clipboard.writeText(text)
    return true
  } catch { /* refused or missing: try the selection route */ }
  if (!doc) return false
  const area = doc.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  doc.body.appendChild(area)
  try {
    area.select()
    return doc.execCommand('copy') === true
  } catch {
    return false
  } finally {
    area.remove()
  }
}
