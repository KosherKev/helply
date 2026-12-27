// Decisions behind the Tools screen, kept free of React so `npm test` covers them (test/tools-screen.test.js).

const PRODUCT_ID = /^[a-z][a-z0-9_-]{1,31}$/

/** Why the connect form cannot be sent yet, or null. The server repeats every check. */
export const connectProblem = ({ product, baseUrl, credential }) => {
  if (!PRODUCT_ID.test(product.trim())) return 'Product id: 2 to 32 lower-case letters, digits, - or _, starting with a letter.'
  if (!/^https?:\/\/\S+$/i.test(baseUrl.trim())) return 'Base URL: the full address, starting with https://.'
  if (!credential.trim()) return 'Enter the read-only credential the product issued.'
  return null
}

/** Connecting an existing id overwrites its address and credential, so the screen asks first. */
export const replacesProduct = (products, product) => products.some((p) => p.product === product.trim())

/** Approval is for exactly the manifest on screen: the hash sent is the one rendered, never a freshly fetched one. */
export const approveBody = (tool) => ({ enabled: true, approveHash: tool.manifestHash })

export const toolStatus = (state) => ({
  enabled: { label: 'On', tone: 'ok' },
  needs_reapproval: { label: 'Changed, needs approval again', tone: 'warn' },
  disabled: { label: 'Off', tone: 'neutral' },
})[state] ?? { label: state, tone: 'neutral' }

const HINTS = {
  approval_mismatch: 'This tool changed after the page loaded, so nothing was approved. The list has been reloaded: read the tool again, then approve it.',
  product_unreachable: 'The product did not answer. Check the base URL and that the product is running.',
  product_error: 'Check the credential and that the product serves /helply/v1/tools.',
  manifest_rejected: 'No tools were stored or changed. Fix the manifest in the product, then try again.',
}

/** Text for a failed call. `err` is an ApiError; the server's message is kept because it names what was wrong. */
export const toolError = (err) => {
  const code = err?.code
  const message = err?.message || 'Something went wrong.'
  if (code === 'approval_mismatch') return HINTS.approval_mismatch
  return HINTS[code] ? `${message.replace(/\.$/, '')}. ${HINTS[code]}` : message
}

/** What still stops the assistant from using tools for customers. Empty means ready. */
export const missingSteps = ({ tools, keys, enabled }) => {
  const out = []
  if (!tools.some((t) => t.state === 'enabled')) out.push('Approve at least one tool.')
  if (!keys.some((k) => k.status === 'active')) out.push('Activate a signing key: with none, every tool call is refused.')
  if (!enabled) out.push('Switch diagnostic tools on for this workspace.')
  return out
}

// Single-line environment variable fields turn line breaks into spaces, which makes a PEM unreadable.
export const oneLinePem = (pem) => String(pem).trim().replace(/\r?\n/g, '\\n')
