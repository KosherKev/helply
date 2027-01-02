import type { KnowledgeDoc, KnowledgeSite } from '../types'

export function syncedInfo(doc: KnowledgeDoc): { label: string; channel: string | null; href: string | null } | null
export function deleteWarning(doc: KnowledgeDoc): string
export function doubleIndexed(docs: KnowledgeDoc[], sites: Pick<KnowledgeSite, 'url'>[]): string[]
