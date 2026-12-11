import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { explain } from '../api'
import { useAsync } from '../hooks/useAsync'
import { Button, Card, Chip, EmptyState, ErrorBanner, PageTitle, Spinner, langName } from '../components/ui'
import type { Faq } from '../types'
import { useAuth } from './auth'

const field = 'mt-1 w-full rounded-xl border border-line bg-white px-3 py-2'
const b64 = (s: string) => { let bin = ''; new TextEncoder().encode(s).forEach((c) => { bin += String.fromCharCode(c) }); return btoa(bin) }

export default function FaqPage() {
  const { call, can } = useAuth()
  const admin = can('admin')
  const [q, setQ] = useState('')
  const list = useAsync(() => call<{ data: Faq[]; nextCursor: string | null }>(`/v1/faqs?limit=100${q ? `&q=${encodeURIComponent(q)}` : ''}`), [q])
  const [edit, setEdit] = useState<{ id: string | null; question: string; answer: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const done = async (text: string) => { setMsg({ ok: true, text }); setEdit(null); await list.reload(true) }
  const guard = async (fn: () => Promise<void>) => { setBusy(true); setMsg(null); try { await fn() } catch (e) { setMsg({ ok: false, text: explain(e) }) } finally { setBusy(false) } }
  const save = () => edit && guard(async () => {
    const body = { question: edit.question, answer: edit.answer }
    if (edit.id) await call(`/v1/faqs/${edit.id}`, { method: 'PUT', body }); else await call('/v1/faqs', { method: 'POST', body })
    await done('Saved.')
  })
  const toggle = (f: Faq) => guard(async () => { await call(`/v1/faqs/${f.id}`, { method: 'PUT', body: { enabled: !f.enabled } }); await list.reload(true) })
  const remove = (f: Faq) => { if (window.confirm('Delete this FAQ entry?')) void guard(async () => { await call(`/v1/faqs/${f.id}`, { method: 'DELETE' }); await done('Deleted.') }) }
  const upload = (f: File) => guard(async () => {
    const r = await call<{ created: number; skipped: number; errors: { row: number; message: string }[] }>('/v1/faqs/import', { method: 'POST', body: { filename: f.name, contentBase64: b64(await f.text()) } })
    await done(`Imported ${r.created}, skipped ${r.skipped} duplicates${r.errors.length ? `, ${r.errors.length} rows had problems (first: row ${r.errors[0].row}, ${r.errors[0].message})` : ''}.`)
  })
  const rows = list.data?.data ?? []
  return (
    <div>
      <PageTitle title="FAQ"><Link to="/app/business" className="text-sm font-medium text-blue underline">Business details</Link></PageTitle>
      <p className="mb-4 max-w-2xl text-sm text-muted">Approved answers the assistant gives word for word. Add at least 5 (or a document under Knowledge) to go live.</p>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div><label htmlFor="faq-q" className="text-sm font-medium">Search</label><input id="faq-q" value={q} onChange={(e) => setQ(e.target.value)} className={field + ' min-w-[220px]'} /></div>
        {admin && <><Button onClick={() => setEdit({ id: null, question: '', answer: '' })}>Add an entry</Button>
          <Button variant="secondary" onClick={() => file.current?.click()}>Import CSV</Button>
          <input ref={file} type="file" accept=".csv" className="sr-only" aria-label="Choose a CSV file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = '' }} /></>}
      </div>
      {admin && <p className="mb-3 text-xs text-muted">CSV columns: question, answer, and optionally language and tags. Up to 1 MB.</p>}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`mb-3 text-sm ${msg.ok ? 'text-ok' : 'text-danger'}`}>{msg.ok ? '✓ ' : '⚠ '}{msg.text}</p>}
      {edit && (
        <Card className="mb-4 p-4">
          <label htmlFor="fq" className="text-sm font-medium">Question</label><input id="fq" value={edit.question} maxLength={300} onChange={(e) => setEdit({ ...edit, question: e.target.value })} className={field} />
          <label htmlFor="fa" className="mt-3 block text-sm font-medium">Answer</label><textarea id="fa" rows={4} maxLength={1000} value={edit.answer} onChange={(e) => setEdit({ ...edit, answer: e.target.value })} className={field} />
          <div className="mt-3 flex gap-2"><Button disabled={busy || edit.question.trim().length < 3 || !edit.answer.trim()} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Button><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button></div>
        </Card>
      )}
      {list.error && <ErrorBanner message={list.error} onRetry={() => void list.reload()} />}
      {list.loading && !list.data && <Spinner />}
      {list.data && rows.length === 0 && <EmptyState title={q ? 'No matches' : 'No FAQ entries yet'}>{q ? 'Try a different word.' : admin ? 'Add your most common questions: delivery, returns, payments, opening hours.' : 'Ask an admin to add entries.'}</EmptyState>}
      {rows.length > 0 && (
        <Card className="overflow-hidden"><ul className="divide-y divide-line">{rows.map((f) => (
          <li key={f.id} className="px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="min-w-0 flex-1 font-medium">{f.question} {!f.enabled && <Chip tone="neutral">Off</Chip>} {f.language !== 'en' && <Chip tone="info">{langName(f.language)}</Chip>}</p>
              {admin && <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => setEdit({ id: f.id, question: f.question, answer: f.answer })}>Edit</Button>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => void toggle(f)}>{f.enabled ? 'Turn off' : 'Turn on'}</Button>
                <Button size="sm" variant="secondary" aria-label={`Delete ${f.question}`} onClick={() => remove(f)}>Delete</Button></div>}
            </div>
            <p className="mt-1 text-sm text-muted">{f.answer}</p>
          </li>
        ))}</ul></Card>
      )}
      {list.data?.nextCursor && <p className="mt-3 text-sm text-muted">Showing the newest 100. Use search to find older entries.</p>}
    </div>
  )
}
