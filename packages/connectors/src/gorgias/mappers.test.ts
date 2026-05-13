import { describe, expect, it } from 'vitest'
import ticketsFixture from './__fixtures__/tickets.json'
import messagesFixture from './__fixtures__/messages.json'
import customersFixture from './__fixtures__/customers.json'
import agentsFixture from './__fixtures__/agents.json'
import tagsFixture from './__fixtures__/tags.json'
import macrosFixture from './__fixtures__/macros.json'
import { mapAgent, mapCustomer, mapMacro, mapMessage, mapTag, mapTeam, mapTicket } from './mappers.js'
import type { GorgiasTicket, GorgiasMessage, GorgiasCustomer, GorgiasUser, GorgiasTag, GorgiasMacro, GorgiasTeam } from './types.js'

const tickets = ticketsFixture.data as GorgiasTicket[]
const messages = messagesFixture.data as GorgiasMessage[]
const customers = customersFixture.data as GorgiasCustomer[]
const agents = agentsFixture.data as GorgiasUser[]
const tags = tagsFixture.data as GorgiasTag[]
const macros = macrosFixture.data as GorgiasMacro[]

describe('mapTicket', () => {
  it('maps a fully-populated open email ticket', () => {
    const ticket = mapTicket(tickets[0]!)
    expect(ticket.externalId).toBe('1001')
    expect(ticket.subject).toBe('Where is my order #9821?')
    expect(ticket.status).toBe('open')
    expect(ticket.channel).toBe('email')
    expect(ticket.tags).toEqual(['order-issue', 'priority'])
    expect(ticket.assigneeExternalId).toBe('2001')
    expect(ticket.teamExternalId).toBe('3001')
    expect(ticket.customerExternalId).toBe('5001')
    expect(ticket.createdAt).toBeInstanceOf(Date)
    expect(ticket.closedAt).toBeUndefined()
  })

  it('maps a closed chat ticket with no assignee user', () => {
    const ticket = mapTicket(tickets[1]!)
    expect(ticket.status).toBe('solved')
    expect(ticket.channel).toBe('chat')
    expect(ticket.assigneeExternalId).toBeUndefined()
    expect(ticket.teamExternalId).toBe('3001')
    expect(ticket.closedAt).toBeInstanceOf(Date)
  })

  it('maps a spam ticket with null subject and no customer', () => {
    const ticket = mapTicket(tickets[2]!)
    expect(ticket.status).toBe('spam')
    expect(ticket.subject).toBe('(no subject)')
    expect(ticket.customerExternalId).toBe('unknown')
    expect(ticket.tags).toHaveLength(0)
  })

  it('maps unknown channel to "unknown"', () => {
    const raw: GorgiasTicket = { ...tickets[0]!, channel: 'whatsapp' }
    expect(mapTicket(raw).channel).toBe('unknown')
  })
})

describe('mapMessage', () => {
  it('maps a public customer message with no sender', () => {
    const msg = mapMessage(messages[0]!)
    expect(msg.externalId).toBe('9001')
    expect(msg.ticketExternalId).toBe('1001')
    expect(msg.isInternal).toBe(false)
    expect(msg.senderType).toBe('system')
    expect(msg.senderExternalId).toBe('system')
    expect(msg.attachments).toHaveLength(0)
  })

  it('maps a public agent reply with a sender', () => {
    const msg = mapMessage(messages[1]!)
    expect(msg.isInternal).toBe(false)
    expect(msg.senderExternalId).toBe('2001')
    expect(msg.senderType).toBe('agent')
    expect(msg.body).toBe("Hi Jane, I'm looking into this right now. I'll update you shortly.")
  })

  it('maps an internal note (not public)', () => {
    const msg = mapMessage(messages[2]!)
    expect(msg.isInternal).toBe(true)
    expect(msg.bodyHtml).toBeUndefined()
    expect(msg.attachments).toHaveLength(1)
    expect(msg.attachments[0]?.name).toBe('shipping-proof.pdf')
    expect(msg.attachments[0]?.contentType).toBe('application/pdf')
    expect(msg.attachments[0]?.sizeBytes).toBe(48210)
  })
})

describe('mapCustomer', () => {
  it('maps a customer with all fields populated', () => {
    const c = mapCustomer(customers[0]!)
    expect(c.externalId).toBe('5001')
    expect(c.name).toBe('Jane Smith')
    expect(c.email).toBe('jane@example.com')
    expect(c.phone).toBe('+14155550100')
    expect(c.preferredLanguage).toBe('en')
    expect(c.preferredTimezone).toBe('America/New_York')
    expect(c.createdAt).toBeInstanceOf(Date)
  })

  it('maps a customer with null optional fields as undefined', () => {
    const c = mapCustomer(customers[1]!)
    expect(c.phone).toBeUndefined()
    expect(c.preferredLanguage).toBeUndefined()
    expect(c.preferredTimezone).toBeUndefined()
  })
})

describe('mapAgent', () => {
  it('maps an active agent', () => {
    const a = mapAgent(agents[0]!)
    expect(a.externalId).toBe('2001')
    expect(a.role).toBe('agent')
    expect(a.active).toBe(true)
    expect(a.teamExternalIds).toHaveLength(0)
  })

  it('maps an admin', () => {
    expect(mapAgent(agents[1]!).role).toBe('admin')
  })

  it('maps an inactive agent', () => {
    expect(mapAgent(agents[2]!).active).toBe(false)
  })

  it('maps any non-admin role to "agent"', () => {
    const raw: GorgiasUser = { ...agents[0]!, role: 'observer' }
    expect(mapAgent(raw).role).toBe('agent')
  })
})

describe('mapTag', () => {
  it('maps a tag with all fields', () => {
    const t = mapTag(tags[0]!)
    expect(t.name).toBe('order-issue')
    expect(t.color).toBe('#FF5733')
    expect(t.description).toBe('Related to order problems')
  })

  it('maps null color to undefined and preserves description', () => {
    const t = mapTag(tags[3]!) // tags[3] = vip, color: null, description: "VIP customer"
    expect(t.color).toBeUndefined()
    expect(t.description).toBe('VIP customer')
  })

  it('maps null description to undefined', () => {
    const t = mapTag(tags[2]!) // tags[2] = returns, description: null
    expect(t.description).toBeUndefined()
    expect(t.color).toBe('#FFC300')
  })
})

describe('mapTeam', () => {
  it('maps a team correctly', () => {
    const raw: GorgiasTeam = { id: 3001, name: 'Support', description: 'Main team', decoration: {} }
    const t = mapTeam(raw)
    expect(t.externalId).toBe('3001')
    expect(t.name).toBe('Support')
    expect(t.description).toBe('Main team')
  })

  it('maps null description to undefined', () => {
    const raw: GorgiasTeam = { id: 3002, name: 'VIP', description: null, decoration: {} }
    expect(mapTeam(raw).description).toBeUndefined()
  })
})

describe('mapMacro', () => {
  it('maps a macro with multiple actions', () => {
    const m = mapMacro(macros[0]!)
    expect(m.externalId).toBe('4001')
    expect(m.name).toBe('Shipping Delay Apology')
    expect(m.actions).toHaveLength(2)
    expect(m.actions[0]?.type).toBe('send-email')
    expect(m.createdAt).toBeInstanceOf(Date)
    expect(m.updatedAt).toBeInstanceOf(Date)
  })

  it('maps a macro with a single action', () => {
    const m = mapMacro(macros[1]!)
    expect(m.actions).toHaveLength(1)
    expect(m.actions[0]?.type).toBe('set-status')
  })
})
