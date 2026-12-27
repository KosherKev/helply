import type { SigningKey, ToolProduct, ToolView } from '../types'

export function connectProblem(f: { product: string; baseUrl: string; credential: string }): string | null
export function replacesProduct(products: ToolProduct[], product: string): boolean
export function approveBody(tool: ToolView): { enabled: true; approveHash: string }
export function toolStatus(state: ToolView['state']): { label: string; tone: 'ok' | 'warn' | 'neutral' }
export function toolError(err: unknown): string
export function missingSteps(s: { tools: ToolView[]; keys: SigningKey[]; enabled: boolean }): string[]
export function oneLinePem(pem: string): string
