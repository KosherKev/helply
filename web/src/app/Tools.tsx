import { useState, type FormEvent } from 'react'
import { useAsync } from '../hooks/useAsync'
import { Button, Card, Chip, CopyButton, EmptyState, ErrorBanner, PageTitle, Spinner } from '../components/ui'
import type { SigningKey, ToolProduct, ToolView, Workspace } from '../types'
import { useAuth } from './auth'
import { approveBody, connectProblem, missingSteps, replacesProduct, toolError, toolStatus, oneLinePem } from './toolsLogic'

const field = 'mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 text-sm'
type Registry = { products: ToolProduct[]; tools: ToolView[] }

function PublicKey({ k }: { k: SigningKey }) {
  return (
    <div className="mt-2 flex flex-col items-start gap-2 sm:flex-row">
      <pre className="log-mono w-full min-w-0 overflow-x-auto rounded-xl bg-ice p-2 text-xs sm:flex-1">{k.publicKeyPem.trim()}</pre>
      <div className="flex flex-col items-start gap-2">
        <CopyButton text={k.publicKeyPem} label="Copy public key" />
        <CopyButton text={() => oneLinePem(k.publicKeyPem)} label="Copy as one line" />
      </div>
    </div>
  )
}

function Tool({ t, busy, onApprove, onDisable }: { t: ToolView; busy: boolean; onApprove: () => void; onDisable: () => void }) {
  const status = toolStatus(t.state)
  return (
    <li className="rounded-xl bg-white p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <code className="log-mono min-w-0 break-all font-semibold">{t.name}</code>
        <Chip tone={status.tone}>{status.label}</Chip>
        <Chip title="Who may use it: S0 anyone, S1 a verified customer, S2 verified in the last 30 minutes">{t.tier}</Chip>
      </div>
      <p className="mt-1">{t.description}</p>
      {t.when_not_to_use && <p className="mt-1 text-muted"><span className="font-medium">Not for:</span> {t.when_not_to_use}</p>}
      <details className="mt-2">
        <summary className="cursor-pointer text-muted">What it accepts, its limits and hash</summary>
        <pre className="log-mono mt-1 overflow-x-auto rounded-xl bg-ice p-2 text-xs">{JSON.stringify({ inputSchema: t.inputSchema, limits: t.limits, tags: t.tags }, null, 2)}</pre>
        <p className="mt-1 text-xs text-muted">Manifest hash <code className="log-mono break-all">{t.manifestHash}</code></p>
      </details>
      <div className="mt-2 flex flex-wrap gap-2">
        {t.state !== 'enabled' && <Button size="sm" disabled={busy} aria-label={`Approve and turn on ${t.name}`} onClick={onApprove}>Approve and turn on</Button>}
        {t.state !== 'disabled' && <Button size="sm" variant="secondary" disabled={busy} aria-label={`Turn off ${t.name}`} onClick={onDisable}>Turn off</Button>}
      </div>
    </li>
  )
}

export default function Tools() {
  const { call, workspace, setWorkspace } = useAuth()
  const reg = useAsync(() => call<Registry>('/v1/tools'), [])
  const keys = useAsync(() => call<{ data: SigningKey[] }>('/v1/tools/keys'), [])
  const [form, setForm] = useState({ product: '', baseUrl: '', credential: '' })
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<{ at: 'setting' | 'connect' | 'tools' | 'keys'; text: string } | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const products = reg.data?.products ?? []
  const tools = reg.data?.tools ?? []
  const keyList = keys.data?.data ?? []
  const enabled = workspace?.settings.diagnosticTools === true
  const reload = () => Promise.all([reg.reload(true), keys.reload(true)])

  /** One write at a time. Always reload afterwards: a failed call may still have changed what is stored. */
  const run = async (name: string, at: NonNullable<typeof err>['at'], fn: () => Promise<void>) => {
    setBusy(name); setErr(null); setNote(null)
    try { await fn() } catch (e) { setErr({ at, text: toolError(e) }) }
    await reload()
    setBusy(null)
  }
  const failed = (at: NonNullable<typeof err>['at']) => err?.at === at && <div className="mt-3"><ErrorBanner message={err.text} /></div>

  const toggle = () => {
    if (!enabled && !window.confirm('Switch diagnostic tools on? Verified customers’ account questions will be answered from the approved tools.')) return
    void run('setting', 'setting', async () => { setWorkspace(await call<Workspace>('/v1/workspace', { method: 'PATCH', body: { settings: { diagnosticTools: !enabled } } })) })
  }

  const connect = (e: FormEvent) => {
    e.preventDefault()
    const problem = connectProblem(form)
    if (problem) { setErr({ at: 'connect', text: problem }); return }
    const body = { product: form.product.trim(), baseUrl: form.baseUrl.trim(), credential: form.credential.trim() }
    if (replacesProduct(products, body.product) && !window.confirm(`“${body.product}” is already connected. Replace its address and credential? They are replaced even if the new manifest is then rejected.`)) return
    void run('connect', 'connect', async () => {
      try {
        const r = await call<{ tools: ToolView[]; key?: SigningKey }>('/v1/tools/products', { method: 'POST', body })
        setForm({ product: '', baseUrl: '', credential: '' })
        setNote(`Connected ${body.product}: ${r.tools.length} tools, ${r.tools.filter((t) => t.state === 'enabled').length} on.${r.key ? ` Signing key ${r.key.kid} was created and is active. Register its public key (below) with the product.` : ''}`)
      } finally {
        setForm((f) => ({ ...f, credential: '' })) // never kept in the page after it was sent, whatever the answer
      }
    })
  }

  const refresh = (product: string) => run(`refresh-${product}`, 'tools', async () => {
    const r = await call<{ tools: ToolView[] }>(`/v1/tools/products/${encodeURIComponent(product)}/refresh`, { method: 'POST' })
    const again = r.tools.filter((t) => t.state === 'needs_reapproval').length
    setNote(`Refreshed ${product}: ${r.tools.length} tools${again ? `, ${again} changed and need approval again` : ''}.`)
  })
  const setTool = (t: ToolView, body: object) => run(`tool-${t.name}`, 'tools', async () => { await call(`/v1/tools/${encodeURIComponent(t.name)}`, { method: 'PUT', body }) })

  const createKey = () => run('key', 'keys', async () => { await call('/v1/tools/keys', { method: 'POST' }) })
  const activate = (k: SigningKey) => {
    if (!window.confirm(`Has every connected product registered the public key for ${k.kid}? Helply does not check. Calls to a product that has not will fail.`)) return
    void run('key', 'keys', async () => { await call(`/v1/tools/keys/${k.kid}/activate`, { method: 'POST' }) })
  }
  const revoke = (k: SigningKey) => {
    if (!window.confirm(k.status === 'active' ? `Remove ${k.kid}, the key in use? Every tool call is refused until another key is active.` : `Remove ${k.kid}?`)) return
    void run('key', 'keys', async () => { await call(`/v1/tools/keys/${k.kid}`, { method: 'DELETE' }) })
  }

  const loading = (reg.loading && !reg.data) || (keys.loading && !keys.data)
  const loadError = reg.error ?? keys.error
  const missing = missingSteps({ tools, keys: keyList, enabled })

  return (
    <div>
      <PageTitle title="Tools" />
      <p className="mb-4 max-w-2xl text-sm text-muted">Diagnostic tools are read-only lookups your product offers. The assistant may ask for one you approved; Helply adds the verified customer identity and never lets a tool change anything.</p>
      {note && <p role="status" className="mb-4 rounded-xl bg-ok-50 px-4 py-3 text-sm text-ok">✓ {note}</p>}
      {loadError && <div className="mb-4"><ErrorBanner message={loadError} onRetry={() => void reload()} /></div>}
      {loading ? <Spinner /> : reg.data && keys.data && (
        <div className="space-y-5">
          <Card className="p-5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl">Diagnostic tools</h2>
              <Chip tone={enabled ? 'ok' : 'neutral'}>{enabled ? 'On' : 'Off'}</Chip>
            </div>
            {missing.length > 0
              ? <ul className="mt-2 list-disc pl-5 text-sm text-muted">{missing.map((m) => <li key={m}>{m}</li>)}</ul>
              : <p className="mt-2 text-sm text-muted">The assistant can use the approved tools for verified customers. Customer tokens need <code className="log-mono">subject_type</code> and <code className="log-mono">role</code> for anything above S0.</p>}
            {failed('setting')}
            <div className="mt-3"><Button size="sm" variant={enabled ? 'secondary' : 'primary'} disabled={busy !== null} onClick={toggle}>{enabled ? 'Switch tools off' : 'Switch tools on'}</Button></div>
          </Card>

          <Card className="p-5">
            <h2 className="text-xl">Products and tools</h2>
            <p className="mt-1 text-sm text-muted">A new tool is off until you approve it. If the product changes a tool, it stops running until you approve it again.</p>
            {failed('tools')}
            {products.length === 0 ? <div className="mt-3"><EmptyState title="No product connected yet">Connect one below.</EmptyState></div> : products.map((p) => (
              <section key={p.product} className="mt-4" aria-label={p.product}>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg">{p.product}</h3>
                  <code className="log-mono min-w-0 break-all text-muted">{p.baseUrl}</code>
                  <Button size="sm" variant="secondary" className="ml-auto" disabled={busy !== null} onClick={() => void refresh(p.product)}>{busy === `refresh-${p.product}` ? 'Checking…' : 'Check for changes'}</Button>
                </div>
                <ul className="mt-2 space-y-2">
                  {tools.filter((t) => t.product === p.product).map((t) => <Tool key={t.name} t={t} busy={busy !== null} onApprove={() => void setTool(t, approveBody(t))} onDisable={() => void setTool(t, { enabled: false })} />)}
                </ul>
              </section>
            ))}
          </Card>

          <Card className="p-5">
            <h2 className="text-xl">Connect a product</h2>
            <p className="mt-1 text-sm text-muted">Helply reads <code className="log-mono">/helply/v1/tools</code> with the credential. It is stored encrypted and never shown again.</p>
            <form onSubmit={connect} noValidate className="mt-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div><label htmlFor="tp-id" className="text-sm font-medium">Product id</label><input id="tp-id" value={form.product} onChange={(e) => setForm({ ...form, product: e.target.value })} placeholder="my-product" autoCapitalize="none" spellCheck={false} className={field} /></div>
                <div><label htmlFor="tp-url" className="text-sm font-medium">Base URL</label><input id="tp-url" type="url" value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} placeholder="https://api.example.com" className={field} /></div>
                <div className="sm:col-span-2"><label htmlFor="tp-cred" className="text-sm font-medium">Service credential (read-only)</label><input id="tp-cred" type="password" autoComplete="new-password" value={form.credential} onChange={(e) => setForm({ ...form, credential: e.target.value })} className={field} /></div>
              </div>
              {failed('connect')}
              <button type="submit" disabled={busy !== null} className="mt-3 rounded-xl bg-blue px-5 py-2.5 font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">{busy === 'connect' ? 'Connecting…' : 'Connect product'}</button>
            </form>
          </Card>

          <Card className="p-5">
            <h2 className="text-xl">Signing keys</h2>
            <p className="mt-1 text-sm text-muted">Helply signs each tool call. Give the product the public key and its id; the private key stays in Helply. To rotate: create a key, register it with the product, then activate it.</p>
            {failed('keys')}
            {keyList.length === 0 ? <p className="mt-3 text-sm text-muted">No key yet. The first product you connect creates one.</p> : (
              <ul className="mt-3 space-y-2">{keyList.map((k) => (
                <li key={k.kid} className="rounded-xl bg-white p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="log-mono font-semibold">{k.kid}</code>
                    <Chip tone={k.status === 'active' ? 'ok' : k.status === 'pending' ? 'warn' : 'neutral'}>{k.status === 'pending' ? 'waiting to be activated' : k.status}</Chip>
                    {k.retireAt && <span className="text-xs text-muted">stops being accepted {new Date(k.retireAt).toLocaleString()}</span>}
                    <span className="ml-auto flex gap-2">
                      {k.status === 'pending' && <Button size="sm" disabled={busy !== null} onClick={() => activate(k)}>Activate</Button>}
                      <Button size="sm" variant="secondary" disabled={busy !== null} aria-label={`Remove key ${k.kid}`} onClick={() => revoke(k)}>Remove</Button>
                    </span>
                  </div>
                  <PublicKey k={k} />
                </li>
              ))}</ul>
            )}
            <div className="mt-3"><Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => void createKey()}>Create a new key</Button></div>
          </Card>
        </div>
      )}
    </div>
  )
}
