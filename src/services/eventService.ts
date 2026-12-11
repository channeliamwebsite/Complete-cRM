import { EventRecord, EventStatus, TicketTier } from '../types/crm';
import { logActivity } from './activityService';
import { authService } from './authService';
import { createId, crmStore, nowIso } from './persistenceAdapter';

export const eventService = {
  list(includeArchived = true): EventRecord[] {
    const events = crmStore.getState().events;
    if (includeArchived) return events;
    return events.filter((e) => e.status !== 'Archived');
  },

  getById(id: string): EventRecord | undefined {
    return crmStore.getState().events.find((e) => e.id === id);
  },

  create(
    input: Omit<EventRecord, 'id' | 'createdAt' | 'updatedAt' | 'ticketTiers'> & {
      ticketTiers?: TicketTier[];
    }
  ): EventRecord {
    const actor = authService.assertPermission('manage_events');
    const now = nowIso();
    const event: EventRecord = {
      ...input,
      id: createId('evt'),
      code: input.code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'EVT',
      ticketTiers:
        input.ticketTiers && input.ticketTiers.length > 0
          ? input.ticketTiers
          : [
              {
                id: createId('tier'),
                name: 'Delegate Pass',
                category: 'Delegate',
                price: 2500,
                capacity: input.capacity,
                soldCount: 0,
                description: 'Standard full event access',
              },
            ],
      createdAt: now,
      updatedAt: now,
    };

    crmStore.setState((prev) => ({
      ...prev,
      events: [event, ...prev.events],
    }));

    logActivity({
      entityType: 'event',
      entityId: event.id,
      eventId: event.id,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Event Created',
      details: `${event.name} (${event.edition}) scheduled for ${event.startDate}`,
    });

    return event;
  },

  update(id: string, patch: Partial<Omit<EventRecord, 'id' | 'createdAt'>>): EventRecord {
    const actor = authService.assertPermission('manage_events');
    let updated: EventRecord | undefined;

    crmStore.setState((prev) => ({
      ...prev,
      events: prev.events.map((ev) => {
        if (ev.id !== id) return ev;
        updated = { ...ev, ...patch, updatedAt: nowIso() };
        return updated;
      }),
    }));

    if (!updated) throw new Error('Event not found.');

    logActivity({
      entityType: 'event',
      entityId: id,
      eventId: id,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Event Updated',
      details: `Updated configuration for ${updated.name}`,
    });

    return updated;
  },

  setStatus(id: string, status: EventStatus): EventRecord {
    return this.update(id, { status });
  },

  archive(id: string): EventRecord {
    return this.update(id, { status: 'Archived' });
  },

  delete(id: string): void {
    const actor = authService.assertPermission('manage_events');
    const existing = this.getById(id);
    if (!existing) throw new Error('Event not found.');

    crmStore.setState((prev) => ({
      ...prev,
      events: prev.events.filter((e) => e.id !== id),
    }));

    logActivity({
      entityType: 'event',
      entityId: id,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Event Deleted',
      details: `Removed event ${existing.name}`,
    });
  },
};
