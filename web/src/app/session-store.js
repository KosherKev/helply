// The signed-in session, kept for the life of the browser tab so a reload does not sign you out.
// sessionStorage on purpose: it ends when the tab closes and is never sent anywhere by itself.
const KEY = 'helply.session'
const tab = () => { try { return globalThis.sessionStorage ?? null } catch { return null } }

export function readSession(store = tab()) {
  try {
    const s = JSON.parse(store.getItem(KEY))
    return s && typeof s.token === 'string' && s.token && s.user && s.role && s.workspace ? s : null
  } catch { return null }
}

export function writeSession(session, store = tab()) {
  try {
    if (session) store.setItem(KEY, JSON.stringify(session))
    else store.removeItem(KEY)
  } catch { /* storage blocked or full: the session stays in memory only */ }
}
