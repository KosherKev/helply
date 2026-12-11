import { useState } from 'react'
import { Link } from 'react-router-dom'
import { explain } from '../api'
import { useAsync } from '../hooks/useAsync'
import { Button, Card, Chip, ErrorBanner, Meter, PageTitle, Spinner } from '../components/ui'
import type { Onboarding as Ob, OnboardingStep } from '../types'
import { useAuth } from './auth'

const field = 'mt-1 w-full rounded-xl border border-line bg-white px-3 py-2'
const LANGS: [string, string][] = [['en', 'English'], ['tw', 'Twi'], ['gaa', 'Ga'], ['ee', 'Ewe'], ['pcm', 'Pidgin']]
const mark = (s: OnboardingStep['status']) => s === 'done' ? { icon: '✓', tone: 'ok' as const, label: 'Done' } : s === 'their_side' ? { icon: '↗', tone: 'warn' as const, label: 'Needs your app' } : s === 'blocked' ? { icon: '⏸', tone: 'neutral' as const, label: 'Waiting' } : { icon: '○', tone: 'info' as const, label: 'To do' }

interface TestResult { reply: { text: string } | null; verified: boolean; trace: { error?: unknown }[] }

function TestCard({ onDone }: { onDone: () => void }) {
  const { call } = useAuth()
  const [userId, setUserId] = useState('')
  const [message, setMessage] = useState('My payment failed, what happened?')
  const [language, setLanguage] = useState('en')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [res, setRes] = useState<(TestResult & { reply?: { text: string } | null; replyText?: string }) | null>(null)
  const run = async () => {
    setBusy(true); setErr(null); setRes(null)
    try { setRes(await call('/v1/onboarding/test', { method: 'POST', body: { userId, message, language } })); onDone() } catch (e) { setErr(explain(e)); onDone() } finally { setBusy(false) }
  }
  const text = res && (res.reply?.text ?? res.replyText)
  return (
    <Card className="p-5">
      <h2 className="text-xl">Test as a customer</h2>
      <p className="mt-1 text-sm text-muted">Runs the real pipeline (your logs, your model) as one of your customers. Nothing shows up in conversations, tickets or analytics.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div><label htmlFor="ot-user" className="text-sm font-medium">Customer id (as it appears in your logs)</label><input id="ot-user" value={userId} onChange={(e) => setUserId(e.target.value)} className={field} /></div>
        <div><label htmlFor="ot-lang" className="text-sm font-medium">Language</label><select id="ot-lang" value={language} onChange={(e) => setLanguage(e.target.value)} className={field}>{LANGS.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></div>
      </div>
      <label htmlFor="ot-msg" className="mt-3 block text-sm font-medium">Message</label>
      <textarea id="ot-msg" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} className={field} />
      {err && <div className="mt-3"><ErrorBanner message={err} /></div>}
      <div className="mt-3"><Button disabled={busy || !userId.trim() || !message.trim()} onClick={() => void run()}>{busy ? 'Running…' : 'Run test'}</Button></div>
      {res && (
        <div className="mt-4 space-y-2" aria-live="polite">
          <p className={`rounded-xl px-3 py-2 text-sm ${res.verified && !res.trace.some((t) => t.error) ? 'bg-ok-50 text-ok' : 'bg-warn-50 text-warn'}`}>
            {res.verified && !res.trace.some((t) => t.error) ? '✓ Verified answer with no errors.' : '⚠ The answer was not verified, or a step failed. Check Connections.'}
          </p>
          {text && <blockquote className="rounded-xl border border-line bg-white p-3 text-sm">{text}</blockquote>}
        </div>
      )}
    </Card>
  )
}

export default function Onboarding() {
  const { call, can } = useAuth()
  const ob = useAsync(() => call<Ob>('/v1/onboarding'), [])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const admin = can('admin')
  const flip = async (path: 'go-live' | 'pause') => {
    if (path === 'go-live' && !window.confirm('Switch the AI on? Customers will start getting AI replies.')) return
    setBusy(true); setErr(null)
    try { ob.setData(await call<Ob>(`/v1/onboarding/${path}`, { method: 'POST' })) } catch (e) { setErr(explain(e)) } finally { setBusy(false) }
  }
  const d = ob.data
  return (
    <div>
      <PageTitle title="Setup" />
      {ob.error && <ErrorBanner message={ob.error} onRetry={() => void ob.reload()} />}
      {ob.loading && !d && <Spinner />}
      {d && (
        <div className="space-y-5">
          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xl">{d.live ? 'The AI is on' : 'The AI is off'}</h2>
                <p className="mt-1 text-sm text-muted">{d.live ? 'Customers are getting AI replies. Pause it any time; chats then go straight to your team.' : d.readyForLive ? 'Everything required is done. Switch it on when you are ready.' : 'Until you switch it on, customer messages are saved and handed to your team.'}</p>
              </div>
              {admin && (d.live
                ? <Button variant="secondary" disabled={busy} onClick={() => void flip('pause')}>Pause the AI</Button>
                : <Button disabled={busy || !d.readyForLive} onClick={() => void flip('go-live')}>Switch the AI on</Button>)}
            </div>
            <div className="mt-4 max-w-md"><Meter value={d.completed / d.total} label={`${d.completed} of ${d.total} steps done`} tone={d.live ? 'ok' : 'info'} /></div>
            {err && <div className="mt-3"><ErrorBanner message={err} /></div>}
          </Card>
          <Card className="overflow-hidden">
            <ol className="divide-y divide-line">{d.steps.map((s) => {
              const m = mark(s.status)
              return (
                <li key={s.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium"><span aria-hidden="true" className="mr-2">{m.icon}</span>{s.title}{s.optional && <span className="ml-2 text-xs font-normal text-muted">(optional)</span>}</p>
                    <p className="text-sm text-muted">{s.description}</p>
                    {s.detail && <p className="mt-1 text-sm">{s.detail}</p>}
                  </div>
                  <div className="flex items-center gap-2"><Chip tone={m.tone}>{m.label}</Chip>
                    {s.status !== 'done' && s.actionPath && s.actionPath !== '/app/onboarding' && admin && <Link to={s.actionPath} className="text-sm font-medium text-blue underline">Open</Link>}
                  </div>
                </li>
              )
            })}</ol>
          </Card>
          {admin ? <TestCard onDone={() => void ob.reload(true)} /> : <p className="text-sm text-muted">Ask an admin to run the test and switch the AI on.</p>}
        </div>
      )}
    </div>
  )
}
