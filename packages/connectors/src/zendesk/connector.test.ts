import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import usersFixture from './__fixtures__/users.json'
import ticketsFixture from './__fixtures__/tickets.json'
import commentsFixture from './__fixtures__/comments.json'
import { ZendeskConnector } from './index.js'

const CREDENTIALS = { subdomain: 'testshop', email: 'admin@company.com', apiToken: 'secret-token' }

function mockFetch(responses: Record<string, unknown>) {
  return vi.fn(async (url: string) => {
    const path = new URL(url).pathname.replace('/api/v2', '')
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

describe('ZendeskConnector', () => {
  let connector: ZendeskConnector

  beforeEach(() => {
    connector = new ZendeskConnector(CREDENTIALS)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('validateCredentials', () => {
    it('resolves when the API returns 200', async () => {
      vi.stubGlobal('fetch', mockFetch({ '/users/me': { user: { id: 1 } } }))
      await expect(connector.validateCredentials()).resolves.toBeUndefined()
    })

    it('throws a descriptive error on 401', async () => {
      vi.stubGlobal('fetch', mockFetchWithStatus(401))
      await expect(connector.validateCredentials()).rejects.toThrow(
        'Zendesk credentials invalid for subdomain "testshop"',
      )
    })

    it('throws a descriptive error on 403', async () => {
      vi.stubGlobal('fetch', mockFetchWithStatus(403))
      await expect(connector.validateCredentials()).rejects.toThrow(
        'Zendesk credentials invalid for subdomain "testshop"',
      )
    })
  })

  describe('extractTickets', () => {
    it('yields all tickets from incremental export', async () => {
      vi.stubGlobal('fetch', mockFetch({
        '/incremental/tickets/cursor': {
          tickets: ticketsFixture.tickets,
          end_of_stream: true,
          after_cursor: null,
        },
      }))
      const results = []
      for await (const ticket of connector.extractTickets()) results.push(ticket)
      expect(results).toHaveLength(ticketsFixture.tickets.length)
      expect(results[0]?.externalId).toBe(String(ticketsFixture.tickets[0]!.id))
    })

    it('respects dateRange by passing start_time', async () => {
      const fetchMock = mockFetch({
        '/incremental/tickets/cursor': { tickets: [], end_of_stream: true, after_cursor: null },
      })
      vi.stubGlobal('fetch', fetchMock)

      const from = new Date('2024-01-01T00:00:00Z')
      const gen = connector.extractTickets({ dateRange: { from } })
      await gen[Symbol.asyncIterator]().next()

      const calledUrl = ((fetchMock as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string) ?? ''
      expect(calledUrl).toContain('start_time=')
    })
  })

  describe('extractMessages', () => {
    it('yields all comments for a ticket', async () => {
      vi.stubGlobal('fetch', mockFetch({
        '/tickets/701/comments': { ...commentsFixture, meta: { has_more: false, after_cursor: null } },
      }))
      const results = []
      for await (const msg of connector.extractMessages('701')) results.push(msg)
      expect(results).toHaveLength(commentsFixture.comments.length)
    })
  })

  describe('ingestAgent', () => {
    it('returns existing agent ID when found by email search', async () => {
      vi.stubGlobal('fetch', mockFetch({
        '/users/search': { users: [usersFixture.users[0]], count: 1 },
      }))
      const id = await connector.ingestAgent({
        externalId: '999',
        name: 'Emma Agent',
        email: 'emma@company.com',
        role: 'agent',
        teamExternalIds: [],
        active: true,
        metadata: {},
      })
      expect(id).toBe('1101')
    })

    it('creates a new agent when not found', async () => {
      let call = 0
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        const path = new URL(url).pathname.replace('/api/v2', '')
        if (path === '/users/search') {
          return { ok: true, status: 200, json: async () => ({ users: [], count: 0 }), headers: { get: () => null, forEach: () => {} } }
        }
        if (path === '/users' && call++ === 0) {
          return { ok: true, status: 201, json: async () => ({ user: { id: 2001 } }), headers: { get: () => null, forEach: () => {} } }
        }
        throw new Error(`Unexpected fetch to ${url}`)
      }))
      const id = await connector.ingestAgent({
        externalId: '50',
        name: 'New Agent',
        email: 'newagent@company.com',
        role: 'agent',
        teamExternalIds: [],
        active: true,
        metadata: {},
      })
      expect(id).toBe('2001')
    })
  })

  describe('ingestCustomer', () => {
    it('returns existing customer ID when found by email search', async () => {
      vi.stubGlobal('fetch', mockFetch({
        '/users/search': { users: [usersFixture.users[2]], count: 1 },
      }))
      const id = await connector.ingestCustomer({
        externalId: '999',
        name: 'Grace Customer',
        email: 'grace@external.com',
        createdAt: new Date(),
        metadata: {},
      })
      expect(id).toBe('801')
    })

    it('creates a new end-user when not found', async () => {
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        const path = new URL(url).pathname.replace('/api/v2', '')
        if (path === '/users/search') {
          return { ok: true, status: 200, json: async () => ({ users: [], count: 0 }), headers: { get: () => null, forEach: () => {} } }
        }
        if (path === '/users') {
          return { ok: true, status: 201, json: async () => ({ user: { id: 3001 } }), headers: { get: () => null, forEach: () => {} } }
        }
        throw new Error(`Unexpected fetch to ${url}`)
      }))
      const id = await connector.ingestCustomer({
        externalId: '60',
        name: 'New Customer',
        email: 'new@external.com',
        createdAt: new Date(),
        metadata: {},
      })
      expect(id).toBe('3001')
    })
  })

  describe('ingestTicket', () => {
    it('creates a ticket via the import API with openmigrate:in-progress tag', async () => {
      const fetchMock = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ ticket: { id: 701 } }),
        headers: { get: () => null, forEach: () => {} },
      }))
      vi.stubGlobal('fetch', fetchMock)

      const idMap = {
        agents: new Map([['2001', '1101']]),
        teams: new Map([['3001', '601']]),
        customers: new Map([['5001', '801']]),
        tags: new Map(),
        tickets: new Map(),
      }

      const id = await connector.ingestTicket(
        {
          externalId: '1001',
          subject: 'Test ticket',
          status: 'open',
          channel: 'email',
          tags: ['order-issue'],
          createdAt: new Date('2024-01-01T00:00:00Z'),
          updatedAt: new Date('2024-01-02T00:00:00Z'),
          customerExternalId: '5001',
          assigneeExternalId: '2001',
          teamExternalId: '3001',
          metadata: {},
        },
        idMap,
      )

      expect(id).toBe('701')
      const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1]?.body as string)
      expect(body.ticket.tags).toContain('openmigrate:in-progress')
      expect(body.ticket.tags).toContain('order-issue')
    })
  })

  describe('ingestMessage', () => {
    it('sends comment without upload tokens', async () => {
      const fetchMock = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({}),
        headers: { get: () => null, forEach: () => {} },
      }))
      vi.stubGlobal('fetch', fetchMock)

      const idMap = {
        agents: new Map([['2001', '1101']]),
        teams: new Map(),
        customers: new Map(),
        tags: new Map(),
        tickets: new Map(),
      }

      await connector.ingestMessage(
        '701',
        {
          externalId: '9001',
          ticketExternalId: '1001',
          body: 'Hello',
          isInternal: false,
          senderType: 'agent',
          senderExternalId: '2001',
          createdAt: new Date(),
          attachments: [],
          metadata: {},
        },
        idMap,
      )

      const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1]?.body as string)
      expect(body.ticket.comment.uploads).toBeUndefined()
      expect(body.ticket.comment.public).toBe(true)
    })

    it('bundles upload tokens into the comment', async () => {
      const fetchMock = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({}),
        headers: { get: () => null, forEach: () => {} },
      }))
      vi.stubGlobal('fetch', fetchMock)

      const idMap = { agents: new Map(), teams: new Map(), customers: new Map(), tags: new Map(), tickets: new Map() }

      await connector.ingestMessage(
        '701',
        {
          externalId: '9002',
          ticketExternalId: '1001',
          body: 'See attachment',
          isInternal: true,
          senderType: 'agent',
          senderExternalId: 'system',
          createdAt: new Date(),
          attachments: [],
          metadata: {},
        },
        idMap,
        ['token-abc', 'token-def'],
      )

      const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1]?.body as string)
      expect(body.ticket.comment.uploads).toEqual(['token-abc', 'token-def'])
      expect(body.ticket.comment.public).toBe(false)
    })
  })

  describe('setupMigrationObservability', () => {
    it('creates two custom ticket fields and caches their IDs', async () => {
      let callCount = 0
      vi.stubGlobal('fetch', vi.fn(async () => {
        const id = 5000 + callCount++
        return {
          ok: true,
          status: 201,
          json: async () => ({ ticket_field: { id, type: 'tagger', title: 'Migration Status' } }),
          headers: { get: () => null, forEach: () => {} },
        }
      }))

      await connector.setupMigrationObservability('job-001')

      // Two POST calls — one for each field
      const fetchMock = (globalThis.fetch as ReturnType<typeof vi.fn>)
      expect(fetchMock.mock.calls).toHaveLength(2)
    })
  })

  describe('updateMigrationMeta', () => {
    it('swaps openmigrate:in-progress tag for openmigrate:complete', async () => {
      const fetchMock = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({}),
        headers: { get: () => null, forEach: () => {} },
      }))
      vi.stubGlobal('fetch', fetchMock)

      await connector.updateMigrationMeta('701', {
        source_helpdesk: 'gorgias',
        source_ticket_id: '1001',
        source_url: 'https://shop.gorgias.com/tickets/1001',
        status: 'complete',
        messages_migrated: 3,
        messages_total: 3,
        attachments_migrated: 1,
        attachments_total: 1,
        migration_started_at: '2024-01-01T00:00:00Z',
        migration_completed_at: '2024-01-01T01:00:00Z',
      })

      const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1]?.body as string)
      expect(body.ticket.additional_tags).toContain('openmigrate:complete')
      expect(body.ticket.remove_tags).toContain('openmigrate:in-progress')
    })

    it('includes custom field updates when field IDs are set', async () => {
      // First call setupMigrationObservability to set field IDs
      let fieldId = 5000
      const fetchMock = vi.fn(async (url: string) => {
        const path = new URL(url).pathname.replace('/api/v2', '')
        if (path === '/ticket_fields') {
          return {
            ok: true, status: 201,
            json: async () => ({ ticket_field: { id: fieldId++, type: 'tagger', title: 'x' } }),
            headers: { get: () => null, forEach: () => {} },
          }
        }
        return {
          ok: true, status: 200,
          json: async () => ({}),
          headers: { get: () => null, forEach: () => {} },
        }
      })
      vi.stubGlobal('fetch', fetchMock)

      await connector.setupMigrationObservability('job-001')
      await connector.updateMigrationMeta('701', {
        source_helpdesk: 'gorgias',
        source_ticket_id: '1001',
        source_url: 'https://shop.gorgias.com/tickets/1001',
        status: 'failed',
        messages_migrated: 1,
        messages_total: 3,
        attachments_migrated: 0,
        attachments_total: 2,
        migration_started_at: '2024-01-01T00:00:00Z',
        migration_completed_at: null,
      })

      // 3rd call is the ticket update
      const updateBody = JSON.parse((fetchMock.mock.calls[2] as [string, RequestInit])[1]?.body as string)
      expect(updateBody.ticket.custom_fields).toHaveLength(2)
      expect(updateBody.ticket.custom_fields[0].value).toBe('failed')
    })
  })

  describe('parseWebhookEvent', () => {
    it('parses a ticket_id payload', () => {
      const event = connector.parseWebhookEvent({ ticket_id: 701 }, {})
      expect(event?.type).toBe('ticket.updated')
      expect(event?.externalId).toBe('701')
    })

    it('returns null for missing ticket_id', () => {
      expect(connector.parseWebhookEvent({ foo: 'bar' }, {})).toBeNull()
    })

    it('returns null for null payload', () => {
      expect(connector.parseWebhookEvent(null, {})).toBeNull()
    })
  })

  describe('supportedExtractions / supportedIngestions', () => {
    it('reports correct extraction types', () => {
      expect(connector.supportedExtractions()).toContain('tickets')
      expect(connector.supportedExtractions()).toContain('messages')
      expect(connector.supportedExtractions()).toContain('macros')
    })

    it('reports correct ingestion types', () => {
      expect(connector.supportedIngestions()).toContain('agents')
      expect(connector.supportedIngestions()).toContain('customers')
    })
  })
})
