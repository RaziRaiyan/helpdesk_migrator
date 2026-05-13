export interface CanonicalCustomer {
  externalId: string
  name: string
  email: string
  phone?: string
  /** e.g. { shopify: '12345', stripe: 'cus_abc' } */
  externalRefs?: Record<string, string>
  preferredLanguage?: string
  preferredTimezone?: string
  organizationExternalId?: string
  createdAt?: Date
  metadata: Record<string, unknown>
}
