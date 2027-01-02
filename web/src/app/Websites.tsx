import { useEffect, useRef, useState, type FormEvent } from 'react'
import { explain } from '../api'
import type { useAsync } from '../hooks/useAsync'
import { Button, Card, ErrorBanner, relTime } from '../components/ui'
import type { KnowledgeSite } from '../types'
import { useAuth } from './auth'
import { indexing, siteStatus, siteUrl } from './knowledgeLogic'

type Sites = ReturnType<typeof useAsync<{ data: KnowledgeSite[] }>>

/** Websites Helply reads itself. `onIndexed` runs when a read finishes, so the document list can refresh. */
export default function Websites({ sites, admin, onIndexed }: { sites: Sites; admin: boolean; onIndexed: () => void }) {
  const { call } = useAuth()
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const list = sites.data?.data ?? []
  const running = list.filter(indexing).length
  const before = useRef(0)
  const { reload } = sites

  useEffect(() => {
    if (running < before.current) onIndexed()
    before.current = running
  }, [running, onIndexed])
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => void reload(true), 3000)
    return () => clearInterval(t)
  }, [running, reload])

  const act = async (run: () => Promise<unknown>) => {
    setBusy(true); setError(null)
    try { await run(); await reload(true) } catch (e) { setError(explain(e)) } finally { setBusy(false) }
  }
  const add = (e: FormEvent) => {
    e.preventDefault()
    const address = siteUrl(url)
    if (!address) { setError('Enter a website address, such as example.com.'); return }
    void act(async () => { await call('/v1/knowledge/sites', { method: 'POST', body: { url: address } }); setUrl('') })
  }
  const again = (s: KnowledgeSite) => void act(() => call(`/v1/knowledge/sites/${s.id}/reindex`, { method: 'POST' }))
  const remove = (s: KnowledgeSite) => {
    if (window.confirm(`Remove ${s.url}? The assistant will stop using its pages.`)) void act(async () => { await call(`/v1/knowledge/sites/${s.id}`, { method: 'DELETE' }); onIndexed() })
  }

  return (
    <Card className="mt-5 p-4">
      <h2 className="text-lg">Websites</h2>
      <p className="mt-1 max-w-2xl text-sm text-muted">Helply reads a public website’s pages and answers from them. Read it again after the site changes.</p>
      {sites.error && <ErrorBanner message={sites.error} onRetry={() => void reload()} />}
      {list.length > 0 && (
        <ul className="mt-3 divide-y divide-line">{list.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span className="font-medium break-all">{s.url}</span>
            <span role="status" className={s.status === 'failed' ? 'text-danger' : 'text-muted'}>{siteStatus(s)}{s.lastIndexedAt && !indexing(s) ? ` · read ${relTime(s.lastIndexedAt)}` : ''}</span>
            {admin && (
              <span className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={busy || indexing(s)} aria-label={`Read ${s.url} again`} onClick={() => again(s)}>Read again</Button>
                <Button size="sm" variant="secondary" disabled={busy} aria-label={`Remove ${s.url}`} onClick={() => remove(s)}>Remove</Button>
              </span>
            )}
          </li>
        ))}</ul>
      )}
      {admin && (
        <form onSubmit={add} className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <label htmlFor="site-url" className="text-sm font-medium">Website address</label>
            <input id="site-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="example.com" inputMode="url" autoComplete="off" className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2" />
          </div>
          <Button type="submit" disabled={busy || !url.trim()}>{busy ? 'Working…' : 'Add website'}</Button>
        </form>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-danger">⚠ {error}</p>}
    </Card>
  )
}
