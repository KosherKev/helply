import type { Role, User, Workspace } from '../types'

export interface StoredSession { token: string; user: User; role: Role; workspace: Workspace }
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export function readSession(store?: Store | null): StoredSession | null
export function writeSession(session: StoredSession | null, store?: Store | null): void
