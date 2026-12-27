// Tool results are not log lines: they carry a kind, the record's own date and named facts.
export const isToolEvidence = (row) => Boolean(row && row.facts && typeof row.facts === 'object')

const words = (s) => String(s).replace(/_/g, ' ')
const show = (v) => (v === true ? 'yes' : v === false ? 'no' : v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v))

export const factList = (facts) => Object.entries(facts || {}).map(([k, v]) => [words(k), show(v)])
export const kindLabel = (kind) => words(kind || 'result')
export const recordDate = (iso) => {
  const d = new Date(iso)
  return iso && !Number.isNaN(d.getTime()) ? d.toLocaleString() : '—'
}
