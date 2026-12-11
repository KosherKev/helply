import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { explain } from '../api'
import { useAsync } from '../hooks/useAsync'
import { Button, Card, ErrorBanner, PageTitle, Spinner } from '../components/ui'
import type { BusinessProfile } from '../types'
import { useAuth } from './auth'

const field = 'mt-1 w-full rounded-xl border border-line bg-white px-3 py-2'
const LANGS: [string, string][] = [['en', 'English'], ['tw', 'Twi'], ['gaa', 'Ga'], ['ee', 'Ewe'], ['fat', 'Fante'], ['dag', 'Dagbani'], ['pcm', 'Pidgin']]
const blank = (p: BusinessProfile) => ({ ...p, website: p.website ?? '', hours: p.hours ?? '', contactEmail: p.contactEmail ?? '', contactPhone: p.contactPhone ?? '', escalation: { email: p.escalation.email ?? '', phone: p.escalation.phone ?? '', whatsapp: p.escalation.whatsapp ?? '' } })
type Form = ReturnType<typeof blank>

export default function Business() {
  const { call, can } = useAuth()
  const admin = can('admin')
  const prof = useAsync(() => call<BusinessProfile>('/v1/business-profile'), [])
  const [f, setF] = useState<Form | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  useEffect(() => { if (prof.data) setF(blank(prof.data)) }, [prof.data])
  const set = <K extends keyof Form>(k: K, v: Form[K]) => { setF((p) => p && { ...p, [k]: v }); setSaved(false) }
  const esc = (k: 'email' | 'phone' | 'whatsapp', v: string) => { setF((p) => p && { ...p, escalation: { ...p.escalation, [k]: v } }); setSaved(false) }
  const save = async () => {
    if (!f) return
    setBusy(true); setErr(null)
    try { prof.setData(await call<BusinessProfile>('/v1/business-profile', { method: 'PUT', body: f })); setSaved(true) } catch (e) { setErr(explain(e)) } finally { setBusy(false) }
  }
  return (
    <div>
      <PageTitle title="Business details"><Link to="/app/business/faq" className="text-sm font-medium text-blue underline">Edit FAQ</Link></PageTitle>
      <p className="mb-4 max-w-2xl text-sm text-muted">The assistant quotes this when customers ask about your business. Do not put secrets or customer data here.</p>
      {prof.error && <ErrorBanner message={prof.error} onRetry={() => void prof.reload()} />}
      {prof.loading && !f && <Spinner />}
      {f && (
        <Card className="p-5">
          <fieldset disabled={!admin || busy} className="grid gap-4 sm:grid-cols-2">
            <div><label htmlFor="b-name" className="text-sm font-medium">Business name</label><input id="b-name" value={f.name} maxLength={80} onChange={(e) => set('name', e.target.value)} className={field} /></div>
            <div><label htmlFor="b-web" className="text-sm font-medium">Website</label><input id="b-web" value={f.website} placeholder="https://" onChange={(e) => set('website', e.target.value)} className={field} /></div>
            <div className="sm:col-span-2"><label htmlFor="b-about" className="text-sm font-medium">What you do (at least 20 characters)</label><textarea id="b-about" rows={3} maxLength={1000} value={f.about} onChange={(e) => set('about', e.target.value)} className={field} /></div>
            <div><label htmlFor="b-hours" className="text-sm font-medium">Opening hours</label><input id="b-hours" value={f.hours} placeholder="Mon to Sat, 8am to 6pm" onChange={(e) => set('hours', e.target.value)} className={field} /></div>
            <div><label htmlFor="b-tz" className="text-sm font-medium">Timezone</label><input id="b-tz" value={f.timezone} onChange={(e) => set('timezone', e.target.value)} className={field} /></div>
            <div><label htmlFor="b-mail" className="text-sm font-medium">Public contact email</label><input id="b-mail" type="email" value={f.contactEmail} onChange={(e) => set('contactEmail', e.target.value)} className={field} /></div>
            <div><label htmlFor="b-tel" className="text-sm font-medium">Public contact phone</label><input id="b-tel" value={f.contactPhone} onChange={(e) => set('contactPhone', e.target.value)} className={field} /></div>
            <div><label htmlFor="b-tone" className="text-sm font-medium">Tone</label><select id="b-tone" value={f.tone} onChange={(e) => set('tone', e.target.value as Form['tone'])} className={field}><option value="friendly">Friendly</option><option value="formal">Formal</option><option value="concise">Concise</option></select></div>
            <div><span className="text-sm font-medium">Languages</span><div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">{LANGS.map(([c, n]) => <label key={c} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={f.languages.includes(c as Form['languages'][number])} onChange={(e) => set('languages', e.target.checked ? [...f.languages, c as Form['languages'][number]] : f.languages.filter((x) => x !== c))} />{n}</label>)}</div></div>
            <div className="sm:col-span-2"><h2 className="text-lg">Where hand-overs go</h2><p className="text-sm text-muted">The assistant tells customers how to reach a person. At least one is needed to go live.</p></div>
            <div><label htmlFor="e-mail" className="text-sm font-medium">Escalation email</label><input id="e-mail" type="email" value={f.escalation.email} onChange={(e) => esc('email', e.target.value)} className={field} /></div>
            <div><label htmlFor="e-tel" className="text-sm font-medium">Escalation phone</label><input id="e-tel" value={f.escalation.phone} onChange={(e) => esc('phone', e.target.value)} className={field} /></div>
            <div><label htmlFor="e-wa" className="text-sm font-medium">Escalation WhatsApp</label><input id="e-wa" value={f.escalation.whatsapp} onChange={(e) => esc('whatsapp', e.target.value)} className={field} /></div>
          </fieldset>
          {err && <div className="mt-4"><ErrorBanner message={err} /></div>}
          {admin ? <div className="mt-4 flex items-center gap-3"><Button disabled={busy || !f.name.trim() || f.languages.length === 0} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Button>{saved && <span role="status" className="text-sm text-ok">✓ Saved</span>}</div> : <p className="mt-4 text-sm text-muted">Only admins can edit this.</p>}
        </Card>
      )}
    </div>
  )
}
