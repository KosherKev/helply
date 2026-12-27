export interface ToolEvidence { id: string; kind: string; observed_at: string; facts: Record<string, unknown> }
export function isToolEvidence(row: unknown): row is ToolEvidence
export function factList(facts: Record<string, unknown>): [string, string][]
export function kindLabel(kind: string): string
export function recordDate(iso: string): string
