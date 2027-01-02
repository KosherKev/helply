// Pure logic for the Knowledge screen, tested by test/web-knowledge.test.js.

const webUrl = (u) => {
  try {
    const url = new URL(u)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}
const host = (u) => webUrl(u)?.hostname.replace(/^www\./, '') ?? null

/** What to show for a document ChatFlow synced; null for one added or crawled here. */
export function syncedInfo(doc) {
  const s = doc.source
  if (!s) return null
  const label = s.kind === 'page' ? 'Website (ChatFlow)' : 'File (ChatFlow)'
  return { label, channel: s.channelLabel || null, href: s.url && webUrl(s.url) ? s.url : null }
}

export function deleteWarning(doc) {
  const base = `Delete “${doc.title}”? The assistant will stop using it.`
  return doc.source ? `${base} It comes from ChatFlow, so the next sync adds it again. To remove it for good, remove it on the website or in ChatFlow.` : base
}

/** Sites that are both indexed here and synced from ChatFlow: their text is stored twice. */
export function doubleIndexed(docs, sites) {
  const synced = new Set(docs.map((d) => (d.source?.kind === 'page' ? host(d.source.url) : null)).filter(Boolean))
  return [...new Set(sites.map((s) => host(s.url)).filter((h) => h && synced.has(h)))]
}
