export type AgentRole = 'admin' | 'agent' | 'viewer'

export interface CanonicalAgent {
  externalId: string
  name: string
  email: string
  role: AgentRole
  teamExternalIds: string[]
  avatarUrl?: string
  active: boolean
  createdAt?: Date
  metadata: Record<string, unknown>
}
