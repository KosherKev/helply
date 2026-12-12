import { useEffect, useState } from 'react'
import { API_URL, PUBLIC_API_URL, explain } from '../api'
import { useAsync } from '../hooks/useAsync'
import { Button, Card, Chip, CodeBlock, CopyButton, ErrorBanner, PageTitle, Spinner } from '../components/ui'
import type { Channel, ChannelCreated, ChannelTest, LogSource, LogSourceTest } from '../types'
import { useAuth } from './auth'

const field = 'mt-1 w-full rounded-xl border border-line bg-white px-3 py-2'

function LogSourceCard() {
  const { call } = useAuth()
  const src = useAsync(() => call<LogSource>('/v1/log-source'), [])
  const [f, setF] = useState({ baseUrl: '', apiKey: '', service: '', userIdField: 'metadata.userId' })
  const [busy, setBusy] = useState<'save' | 'test' | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [test, setTest] = useState<LogSourceTest | null>(null)
  useEffect(() => { if (src.data) setF((p) => ({ ...p, baseUrl: src.data?.baseUrl ?? '', service: src.data?.service ?? '', userIdField: src.data?.userIdField ?? 'metadata.userId' })) }, [src.data])

  const save = async () => {
    setBusy('save'); setErr(null); setSaved(false)
    try { src.setData(await call<LogSource>('/v1/log-source', { method: 'PUT', body: f })); setF((p) => ({ ...p, apiKey: '' })); setSaved(true); setTest(null) } catch (e) { setErr(explain(e)) } finally { setBusy(null) }
  }
  const run = async () => {
    setBusy('test'); setErr(null)
    try { setTest(await call<LogSourceTest>('/v1/log-source/test', { method: 'POST' })) } catch (e) { setErr(explain(e)) } finally { setBusy(null) }
  }
  return (
    <Card className="p-5">
      <h2 className="text-xl">Log source</h2>
      <p className="mt-1 text-sm text-muted">A central-logging-service (or compatible) with a <strong>read-only</strong> key. Helply only ever reads logs for the verified customer.</p>
      {src.loading && !src.data ? <div className="mt-3"><Spinner /></div> : (
        <>
          {src.data?.source && <p className="mt-2 text-sm">Currently: <Chip tone="ok">{src.data.source === 'environment' ? 'set by server environment' : 'configured'}</Chip> key {src.data.apiKeyMasked}</p>}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div><label htmlFor="ls-url" className="text-sm font-medium">Base URL</label><input id="ls-url" value={f.baseUrl} onChange={(e) => setF({ ...f, baseUrl: e.target.value })} placeholder="https://logs.example.com" className={field} /></div>
            <div><label htmlFor="ls-svc" className="text-sm font-medium">Service name</label><input id="ls-svc" value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })} placeholder="my-api" className={field} /></div>
            <div><label htmlFor="ls-key" className="text-sm font-medium">API key (logs:read)</label><input id="ls-key" type="password" autoComplete="off" value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value })} placeholder={src.data?.apiKeyMasked ? 'Leave blank to keep the current key' : ''} className={field} /></div>
            <div><label htmlFor="ls-uid" className="text-sm font-medium">User id field</label><input id="ls-uid" value={f.userIdField} onChange={(e) => setF({ ...f, userIdField: e.target.value })} className={field} /></div>
          </div>
          {err && <div className="mt-3"><ErrorBanner message={err} /></div>}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button disabled={busy !== null || !f.baseUrl || !f.service} onClick={() => void save()}>{busy === 'save' ? 'Saving…' : 'Save'}</Button>
            <Button variant="secondary" disabled={busy !== null} onClick={() => void run()}>{busy === 'test' ? 'Testing…' : 'Test connection'}</Button>
            {saved && <span role="status" className="text-sm text-ok">✓ Saved</span>}
          </div>
          {test && (
            <div className="mt-4" aria-live="polite">
              {test.ok ? <p className="rounded-xl bg-ok-50 px-3 py-2 text-ok">✓ Connected. Found {test.sampleCount} recent log lines, and filtering by user id works.</p> : (
                <ul className="space-y-2">{test.issues.map((i) => <li key={i.code} role="alert" className="rounded-xl bg-danger-50 px-3 py-2 text-danger"><span aria-hidden="true">⚠ </span>{i.message}</li>)}</ul>
              )}
            </div>
          )}
        </>
      )}
    </Card>
  )
}

function IdentityCard() {
  const { call, can, workspace } = useAuth()
  const id = useAsync(() => call<{ configured: boolean; secretSource: string; tokenMaxAgeSeconds: number }>('/v1/identity'), [])
  const [userId, setUserId] = useState('usr_demo_ama')
  const [token, setToken] = useState<string | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const mint = async () => { setErr(null); try { setToken((await call<{ token: string }>('/v1/identity/tokens', { method: 'POST', body: { userId, name: userId } })).token) } catch (e) { setErr(explain(e)) } }
  const rotate = async () => {
    if (!window.confirm('Rotate the signing secret? Every customer token signed with the old one stops working immediately.')) return
    setErr(null); try { setSecret((await call<{ secret: string }>('/v1/identity/rotate-secret', { method: 'POST' })).secret) } catch (e) { setErr(explain(e)) }
  }
  const snippet = `// On YOUR backend, when a logged-in user opens support:
const crypto = require("node:crypto");
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const head = b64u({ alg: "HS256", typ: "JWT" });
const body = b64u({ sub: user.id, name: user.name, tenant: "${workspace?.id ?? 'YOUR_WORKSPACE_ID'}", iat: now, exp: now + 600 });
const sig = crypto.createHmac("sha256", process.env.HELPLY_SIGNING_SECRET).update(head + "." + body).digest("base64url");
const token = head + "." + body + "." + sig; // send this to the chat widget

// Or mint one with an API key (scope identity:mint):
// POST ${API_URL}/v1/identity/tokens  { "userId": user.id, "name": user.name }`
  return (
    <Card className="p-5">
      <h2 className="text-xl">Customer identity</h2>
      <p className="mt-1 text-sm text-muted">Your backend vouches for who the customer is with a short-lived signed token. That verified id is the only one Helply uses to read logs. Your logs must carry the same id in <code className="log-mono">metadata.userId</code>.</p>
      {id.data && <p className="mt-2 text-sm">Signing secret: <Chip tone={id.data.configured ? 'ok' : 'danger'}>{id.data.configured ? 'configured' : 'not set'}</Chip> <span className="text-muted">({id.data.secretSource === 'environment' ? 'from HELPLY_JWT_SECRET' : 'stored for this workspace'}, tokens last {Math.round(id.data.tokenMaxAgeSeconds / 60)} min)</span></p>}
      <div className="mt-3"><CodeBlock label="Node.js" code={snippet} /></div>
      <div className="mt-4 rounded-xl bg-ice p-3">
        <label htmlFor="mint" className="text-sm font-medium">Mint a test token</label>
        <div className="mt-1 flex flex-wrap gap-2"><input id="mint" value={userId} onChange={(e) => setUserId(e.target.value)} className="min-w-[200px] flex-1 rounded-xl border border-line bg-white px-3 py-2 text-sm" /><Button variant="secondary" disabled={!userId.trim()} onClick={() => void mint()}>Mint token</Button></div>
        {token && <div className="mt-2 flex items-start gap-2"><code className="log-mono min-w-0 flex-1 break-all rounded bg-white p-2 text-xs">{token}</code><CopyButton text={token} /></div>}
      </div>
      {can('owner') && id.data?.secretSource === 'workspace' && <div className="mt-3"><Button variant="secondary" size="sm" onClick={() => void rotate()}>Rotate signing secret</Button></div>}
      {secret && <div className="mt-3 rounded-xl border border-warn bg-warn-50 p-3 text-sm"><p className="font-medium">New secret (shown once)</p><div className="mt-1 flex items-start gap-2"><code className="log-mono min-w-0 flex-1 break-all text-xs">{secret}</code><CopyButton text={secret} /></div></div>}
      {err && <div className="mt-3"><ErrorBanner message={err} /></div>}
    </Card>
  )
}

function ChatFlowChannels() {
  const { call, can } = useAuth()
  const list = useAsync(() => call<{ data: Channel[] }>('/v1/channels'), [])
  const [f, setF] = useState({ label: '', externalId: '' })
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [shown, setShown] = useState<{ channelId: string; relayKey: string } | null>(null)
  const [tests, setTests] = useState<Record<string, ChannelTest>>({})
  const reload = async () => { list.setData(await call<{ data: Channel[] }>('/v1/channels')) }
  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name); setErr(null)
    try { await fn() } catch (e) { setErr(explain(e)) } finally { setBusy(null) }
  }
  const create = () => run('create', async () => {
    const c = await call<ChannelCreated>('/v1/channels', { method: 'POST', body: { kind: 'chatflow', label: f.label.trim(), externalId: f.externalId.trim() } })
    setShown({ channelId: c.id, relayKey: c.relayKey }); setF({ label: '', externalId: '' }); await reload()
  })
  const rotate = (c: Channel) => {
    if (!window.confirm('Rotate the relay key? The old key stops working immediately, so ChatFlow must be given the new one.')) return
    void run(`rotate-${c.id}`, async () => { const r = await call<{ relayKey: string }>(`/v1/channels/${c.id}/rotate-key`, { method: 'POST' }); setShown({ channelId: c.id, relayKey: r.relayKey }); await reload() })
  }
  const remove = (c: Channel) => {
    if (!window.confirm(`Disconnect "${c.label}"? ChatFlow will stop reaching Helply until you connect it again.`)) return
    void run(`del-${c.id}`, async () => { await call(`/v1/channels/${c.id}`, { method: 'DELETE' }); setShown((p) => (p?.channelId === c.id ? null : p)); await reload() })
  }
  const test = (c: Channel) => run(`test-${c.id}`, async () => { const t = await call<ChannelTest>(`/v1/channels/${c.id}/test`, { method: 'POST' }); setTests((p) => ({ ...p, [c.id]: t })); await reload() })
  const channels = list.data?.data ?? []
  if (!can('admin')) return <p className="mt-3 text-sm text-muted">Only admins can connect ChatFlow.</p>
  return (
    <div className="mt-4 rounded-xl bg-ice p-4">
      <h3 className="text-lg">Connect ChatFlow</h3>
      <p className="mt-1 text-sm text-muted">In ChatFlow, open the property's AI settings and enter the base URL below and the relay key. Helply then answers that property's chats and ChatFlow tells it when a person takes over.</p>
      <p className="mt-2 text-sm">Base URL <code className="log-mono">{PUBLIC_API_URL}</code> <CopyButton text={PUBLIC_API_URL} /></p>
      {list.loading && !list.data ? <div className="mt-3"><Spinner /></div> : channels.length > 0 && (
        <ul className="mt-3 space-y-2">
          {channels.map((c) => (
            <li key={c.id} className="rounded-xl bg-white p-3">
              <div className="flex flex-wrap items-center gap-2">
                <strong>{c.label}</strong>
                <Chip tone={c.status === 'connected' ? 'ok' : c.status === 'error' ? 'danger' : 'neutral'}>{c.status === 'pending' ? 'waiting for ChatFlow' : c.status}</Chip>
                <span className="text-sm text-muted">widget <code className="log-mono">{c.externalId}</code> · key <code className="log-mono">{c.keyPrefix}…</code>{c.lastSeenAt ? ` · last call ${new Date(c.lastSeenAt).toLocaleString()}` : ''}</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => void test(c)}>{busy === `test-${c.id}` ? 'Checking…' : 'Check connection'}</Button>
                <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => rotate(c)}>Rotate key</Button>
                <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => remove(c)}>Disconnect</Button>
              </div>
              {tests[c.id] && (tests[c.id].ok
                ? <p className="mt-2 rounded-xl bg-ok-50 px-3 py-2 text-ok" role="status">✓ ChatFlow is calling Helply.</p>
                : <ul className="mt-2 space-y-2">{tests[c.id].issues.map((i) => <li key={i.code} role="alert" className="rounded-xl bg-danger-50 px-3 py-2 text-danger"><span aria-hidden="true">⚠ </span>{i.message}</li>)}</ul>)}
              {shown?.channelId === c.id && (
                <div className="mt-2 rounded-xl border border-warn bg-warn-50 p-3 text-sm">
                  <p className="font-medium">Relay key (shown once, copy it now)</p>
                  <div className="mt-1 flex items-start gap-2"><code className="log-mono min-w-0 flex-1 break-all text-xs">{shown.relayKey}</code><CopyButton text={shown.relayKey} /></div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div><label htmlFor="cf-label" className="text-sm font-medium">Name</label><input id="cf-label" maxLength={60} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="Main website" className={field} /></div>
        <div><label htmlFor="cf-wid" className="text-sm font-medium">ChatFlow widget id</label><input id="cf-wid" value={f.externalId} onChange={(e) => setF({ ...f, externalId: e.target.value })} placeholder="cf_xxxxxxxxxxxx" className={field} /></div>
      </div>
      {err && <div className="mt-3"><ErrorBanner message={err} /></div>}
      <div className="mt-3"><Button disabled={busy !== null || !f.label.trim() || !f.externalId.trim()} onClick={() => void create()}>{busy === 'create' ? 'Connecting…' : 'Connect ChatFlow'}</Button></div>
    </div>
  )
}

function ChannelsCard() {
  const { workspace } = useAuth()
  const curl = `curl -X POST ${API_URL}/v1/support/message \\
  -H "Content-Type: application/json" \\
  -d '{ "message": "I paid with MoMo but my order is unpaid",
        "token": "<customer token from your backend>",
        "conversationId": "<from the previous reply, optional>" }'`
  const anon = `# Anonymous visitors (knowledge-base answers only) identify the workspace with its public key:
-d '{ "message": "How long does delivery take?", "publicKey": "${workspace?.publicKey ?? ''}" }'`
  return (
    <Card className="p-5">
      <h2 className="text-xl">Channels</h2>
      <p className="mt-1 text-sm text-muted">Connect ChatFlow below, or call the API from any chat front end: pass the customer token and <code className="log-mono">conversationId</code> on every turn of <code className="log-mono">/v1/support/message</code>.</p>
      <ChatFlowChannels />
      <div className="mt-3 space-y-3"><CodeBlock label="curl" code={curl} /><CodeBlock label="anonymous" code={anon} /></div>
    </Card>
  )
}

export default function Connections() {
  return (
    <div>
      <PageTitle title="Connections" />
      <div className="space-y-5"><LogSourceCard /><IdentityCard /><ChannelsCard /></div>
    </div>
  )
}
