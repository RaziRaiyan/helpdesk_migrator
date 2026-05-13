export interface CanonicalMacroAction {
  type: string
  value?: unknown
}

export interface CanonicalMacro {
  externalId: string
  name: string
  actions: CanonicalMacroAction[]
  createdAt: Date
  updatedAt: Date
  metadata: Record<string, unknown>
}
