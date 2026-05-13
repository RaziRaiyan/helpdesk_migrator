import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ticketsFixture from './__fixtures__/tickets.json'
import messagesFixture from './__fixtures__/messages.json'
import customersFixture from './__fixtures__/customers.json'
import tagsFixture from './__fixtures__/tags.json'
import macrosFixture from './__fixtures__/macros.json'
import { GorgiasConnector } from './index.js'

const CREDENTIALS = { domain: 'testshop', email: 'test@company.com', apiKey: 'secret-key' }

function mockFetch(responses: Record<string, unknown>) {
  return vi.fn(async (url: string) => {
    const path = new URL(url).pathname.replace('/api', '')
    const body = responses[path] ?? responses['*']
    if (!body) throw new Error(`Unexpected fetch to ${url}`)
    return {
      ok: true,
      status: 200,
      json: async () => body,
      headers: { get: () => null, forEach: () => {} },
    }
  }) as unknown as typeof fetch
}

function mockFetchWithStatus(status: number) {
  return vi.fn(async () => ({
    ok: status < 400,
    status,
    json: async () => ({ errors: [{ message: 'Unauthorized' }] }),
    headers: { get: () => null, forEach: () => {} },
  })) as unknown as typeof fetch
}

describe('GorgiasConnector', () => {
  let connector: GorgiasConnector

  beforeEach(() => {
    connector = new GorgiasConnector(CREDENTIALS)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('validateCredentials', () => {
    it('resolves when the API returns 200', async () => {
      vi.stubGlobal('fetch', mockFetch({ '/users': { data: [], meta: { next_cursor: null, nb_objects: 0 } } }))
      await expect(connector.validateCredentials()).resolves.toBeUndefined()
    })

    it('throws a descriptive error on 401', async () => {
      vi.stubGlobal('fetch', mockFetchWithStatus(401))
      await expect(connector.validateCredentials()).rejects.toThrow(
        'Gorgias credentials are invalid for domain "testshop"',
      )
    })

    it('throws a descriptive error on 403', async () => {
      vi.stubGlobal('fetch', mockFetchWithStatus(403))
      await expect(connector.validateCredentials()).rejects.toThrow(
        'Gorgias credentials are invalid for domain "testshop"',
      )
    })
  })

  describe('extractTickets', () => {
    it('yields all tickets from a single page', async () => {
      vi.stubGlobal('fetch', mockFetch({ '/tickets': ticketsFixture }))
      const results = []
      for await (const ticket of connector.extractTickets()) {
        results.push(ticket)
      }
      expect(results).toHaveLength(3)
      expect(results[0]?.externalId).toBe('1001')
      expect(results[1]?.externalId).toBe('1002')
    })

    it('passes dateRange filter as query params', async () => {
      const fetchMock = mockFetch({ '/tickets': { data: [], meta: { next_cursor: null, nb_objects: 0 } } })
      vi.stubGlobal('fetch', fetchMock)

      const from = new Date('2024-01-01T00:00:00Z')
      const gen = connector.extractTickets({ dateRange: { from } })
      await gen[Symbol.asyncIterator]().next()

      const calledUrl = ((fetchMock as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string) ?? ''
      expect(calledUrl).toContain('created_datetime__gte=2024-01-01')
    })

    it('follows cursor pagination across multiple pages', async () => {
      const page1 = {
        data: [ticketsFixture.data[0]],
        meta: { next_cursor: 'cursor-abc', nb_objects: 2 },
      }
      const page2 = {
        data: [ticketsFixture.data[1]],
        meta: { next_cursor: null, nb_objects: 2 },
      }

      let call = 0
      vi.stubGlobal('fetch', vi.fn(async () => {
        const body = call++ === 0 ? page1 : page2
        return { ok: true, status: 200, json: async () => body, headers: { get: () => null, forEach: () => {} } }
      }))

      const results = []
      for await (const ticket of connector.extractTickets()) results.push(ticket)
      expect(results).toHaveLength(2)
    })
  })

  describe('extractMessages', () => {
    it('yields all messages for a ticket', async () => {
      vi.stubGlobal('fetch', mockFetch({ '/messages': messagesFixture }))
      const results = []
      for await (const msg of connector.extractMessages('1001')) results.push(msg)
      expect(results).toHaveLength(3)
      expect(results[2]?.isInternal).toBe(true)
    })
  })

  describe('extractCustomers', () => {
    it('yields all customers', async () => {
      vi.stubGlobal('fetch', mockFetch({ '/customers': customersFixture }))
      const results = []
      for await (const c of connector.extractCustomers()) results.push(c)
      expect(results).toHaveLength(2)
      expect(results[0]?.email).toBe('jane@example.com')
    })
  })

  describe('extractTags', () => {
    it('yields all tags from a flat response', async () => {
      vi.stubGlobal('fetch', mockFetch({ '/tags': tagsFixture }))
      const results = []
      for await (const t of connector.extractTags()) results.push(t)
      expect(results).toHaveLength(4)
      expect(results[0]?.name).toBe('order-issue')
    })
  })

  describe('extractMacros', () => {
    it('yields all macros', async () => {
      vi.stubGlobal('fetch', mockFetch({ '/macros': macrosFixture }))
      const results = []
      for await (const m of connector.extractMacros!()) results.push(m)
      expect(results).toHaveLength(2)
      expect(results[0]?.name).toBe('Shipping Delay Apology')
      expect(results[0]?.actions).toHaveLength(2)
    })
  })

  describe('estimateCount', () => {
    it('returns nb_objects from the API response', async () => {
      vi.stubGlobal('fetch', mockFetch({
        '/tickets': { data: [], meta: { next_cursor: null, nb_objects: 87500 } },
      }))
      expect(await connector.estimateCount('tickets')).toBe(87500)
    })

    it('returns 0 for unsupported entity types', async () => {
      expect(await connector.estimateCount('macros')).toBe(0)
    })
  })

  describe('supportedExtractions', () => {
    it('includes all expected entity types', () => {
      const extractions = connector.supportedExtractions()
      expect(extractions).toContain('tickets')
      expect(extractions).toContain('messages')
      expect(extractions).toContain('customers')
      expect(extractions).toContain('agents')
      expect(extractions).toContain('teams')
      expect(extractions).toContain('tags')
      expect(extractions).toContain('macros')
    })
  })

  describe('parseWebhookEvent', () => {
    it('parses a ticket-created webhook', () => {
      const event = connector.parseWebhookEvent({ id: 1001, type: 'ticket-created' }, {})
      expect(event?.type).toBe('ticket.created')
      expect(event?.externalId).toBe('1001')
    })

    it('parses a message-created webhook', () => {
      const event = connector.parseWebhookEvent({ id: 9001, type: 'message-created' }, {})
      expect(event?.type).toBe('message.created')
    })

    it('returns null for unknown event types', () => {
      expect(connector.parseWebhookEvent({ id: 1, type: 'unknown-event' }, {})).toBeNull()
    })

    it('returns null for malformed payloads', () => {
      expect(connector.parseWebhookEvent({}, {})).toBeNull()
      expect(connector.parseWebhookEvent(null, {})).toBeNull()
    })
  })

  describe('ingestAgent', () => {
    it('throws because Gorgias does not support agent creation via API', async () => {
      await expect(
        connector.ingestAgent({ externalId: '1', name: 'X', email: 'x@x.com', role: 'agent', teamExternalIds: [], active: true, metadata: {} }),
      ).rejects.toThrow('not supported via API')
    })
  })

  describe('updateMigrationMeta', () => {
    it('fetches current tags, strips old openmigrate tag, adds new one, then patches ticket', async () => {
      const ticketWithTags = {
        tags: [{ name: 'order-issue' }, { name: 'openmigrate:in-progress' }],
      }
      let patchBody: unknown

      vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        const path = new URL(url).pathname.replace('/api', '')
        if (path === '/tickets/1001' && init?.method !== 'PATCH') {
          return { ok: true, status: 200, json: async () => ticketWithTags, headers: { get: () => null, forEach: () => {} } }
        }
        patchBody = JSON.parse(init?.body as string)
        return { ok: true, status: 200, json: async () => ({}), headers: { get: () => null, forEach: () => {} } }
      }))

      await connector.updateMigrationMeta('1001', {
        source_helpdesk: 'zendesk',
        source_ticket_id: '701',
        source_url: 'https://testshop.zendesk.com/tickets/701',
        status: 'complete',
        messages_migrated: 5,
        messages_total: 5,
        attachments_migrated: 2,
        attachments_total: 2,
        migration_started_at: '2024-01-01T00:00:00Z',
        migration_completed_at: '2024-01-01T02:00:00Z',
      })

      const body = patchBody as { tags: Array<{ name: string }> }
      const tagNames = body.tags.map((t) => t.name)
      expect(tagNames).toContain('openmigrate:complete')
      expect(tagNames).toContain('order-issue')
      expect(tagNames).not.toContain('openmigrate:in-progress')
    })
  })
})
