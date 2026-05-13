import { describe, expect, it } from 'vitest'
import ticketsFixture from './__fixtures__/tickets.json'
import commentsFixture from './__fixtures__/comments.json'
import usersFixture from './__fixtures__/users.json'
import { mapComment, mapGroup, mapTagString, mapTicket, mapUser } from './mappers.js'
import type { ZendeskTicket, ZendeskComment, ZendeskUser, ZendeskGroup } from './types.js'

const tickets = ticketsFixture.tickets as ZendeskTicket[]
const comments = commentsFixture.comments as ZendeskComment[]
const users = usersFixture.users as ZendeskUser[]

describe('mapTicket', () => {
  it('maps a high-priority open email ticket', () => {
    const t = mapTicket(tickets[0]!)
    expect(t.externalId).toBe('201')
    expect(t.subject).toBe('Cannot log into my account')
    expect(t.status).toBe('open')
    expect(t.priority).toBe('high')
    expect(t.channel).toBe('email')
    expect(t.tags).toEqual(['login', 'account', 'urgent'])
    expect(t.assigneeExternalId).toBe('1101')
    expect(t.teamExternalId).toBe('601')
    expect(t.customerExternalId).toBe('801')
    expect(t.organizationExternalId).toBe('901')
    expect(t.customFields).toEqual({ '360001': 'enterprise', '360002': true })
    expect(t.createdAt).toBeInstanceOf(Date)
  })

  it('maps a pending ticket with no assignee', () => {
    const t = mapTicket(tickets[1]!)
    expect(t.status).toBe('pending')
    expect(t.priority).toBe('normal')
    expect(t.assigneeExternalId).toBeUndefined()
    expect(t.organizationExternalId).toBeUndefined()
    expect(t.customFields).toEqual({})
  })

  it('maps a closed ticket', () => {
    expect(mapTicket(tickets[2]!).status).toBe('closed')
  })

  it('maps "new" status to "open"', () => {
    const raw: ZendeskTicket = { ...tickets[0]!, status: 'new' }
    expect(mapTicket(raw).status).toBe('open')
  })

  it('maps "hold" status to "pending"', () => {
    const raw: ZendeskTicket = { ...tickets[0]!, status: 'hold' }
    expect(mapTicket(raw).status).toBe('pending')
  })

  it('maps unknown channel to "unknown"', () => {
    const raw: ZendeskTicket = { ...tickets[0]!, channel: 'messenger' }
    expect(mapTicket(raw).channel).toBe('unknown')
  })

  it('maps null priority to "normal"', () => {
    const raw: ZendeskTicket = { ...tickets[0]!, priority: null }
    expect(mapTicket(raw).priority).toBe('normal')
  })
})

describe('mapComment', () => {
  it('maps a public customer comment', () => {
    const msg = mapComment(comments[0]!, 201)
    expect(msg.externalId).toBe('5001')
    expect(msg.ticketExternalId).toBe('201')
    expect(msg.isInternal).toBe(false)
    expect(msg.senderExternalId).toBe('801')
    expect(msg.attachments).toHaveLength(0)
    expect(msg.createdAt).toBeInstanceOf(Date)
  })

  it('maps a public agent comment with an attachment', () => {
    const msg = mapComment(comments[1]!, 201)
    expect(msg.isInternal).toBe(false)
    expect(msg.attachments).toHaveLength(1)
    expect(msg.attachments[0]?.name).toBe('reset-guide.pdf')
    expect(msg.attachments[0]?.contentType).toBe('application/pdf')
    expect(msg.attachments[0]?.sizeBytes).toBe(32768)
  })

  it('maps an internal note', () => {
    const msg = mapComment(comments[2]!, 201)
    expect(msg.isInternal).toBe(true)
    expect(msg.attachments).toHaveLength(0)
  })
})

describe('mapUser', () => {
  it('maps an agent correctly', () => {
    const agent = mapUser(users[0]!) as import('@openmigrate/shared').CanonicalAgent
    expect(agent.externalId).toBe('1101')
    expect(agent.role).toBe('agent')
    expect(agent.active).toBe(true)
    expect(agent.teamExternalIds).toEqual(['601'])
  })

  it('maps an admin correctly', () => {
    const admin = mapUser(users[1]!) as import('@openmigrate/shared').CanonicalAgent
    expect(admin.role).toBe('admin')
    expect(admin.teamExternalIds).toHaveLength(0)
  })

  it('maps an end-user as CanonicalCustomer', () => {
    const customer = mapUser(users[2]!) as import('@openmigrate/shared').CanonicalCustomer
    expect(customer.externalId).toBe('801')
    expect(customer.email).toBe('grace@external.com')
    expect(customer.organizationExternalId).toBe('901')
    // Customers don't have a role field
    expect('role' in customer).toBe(false)
  })

  it('marks suspended agents as inactive', () => {
    const raw: ZendeskUser = { ...users[0]!, suspended: true }
    const agent = mapUser(raw) as import('@openmigrate/shared').CanonicalAgent
    expect(agent.active).toBe(false)
  })
})

describe('mapGroup', () => {
  it('maps a group to a CanonicalTeam', () => {
    const raw: ZendeskGroup = {
      id: 601,
      name: 'Tier 1 Support',
      description: 'First-line agents',
      deleted: false,
      created_at: '2022-01-01T00:00:00Z',
    }
    const team = mapGroup(raw)
    expect(team.externalId).toBe('601')
    expect(team.name).toBe('Tier 1 Support')
    expect(team.description).toBe('First-line agents')
  })

  it('maps empty description to undefined', () => {
    const raw: ZendeskGroup = {
      id: 602,
      name: 'Billing',
      description: '',
      deleted: false,
      created_at: '2022-01-01T00:00:00Z',
    }
    expect(mapGroup(raw).description).toBeUndefined()
  })
})

describe('mapTagString', () => {
  it('maps a raw tag string to CanonicalTag', () => {
    const t = mapTagString('urgent')
    expect(t.name).toBe('urgent')
    expect(t.color).toBeUndefined()
    expect(t.description).toBeUndefined()
  })
})
