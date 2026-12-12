import { ActivityRecord } from '../types/crm';
import { createId, crmStore, nowIso } from './persistenceAdapter';

export function logActivity(params: {
  entityType: ActivityRecord['entityType'];
  entityId: string;
  eventId?: string;
  actorId: string;
  actorName: string;
  action: string;
  details: string;
}): void {
  const entry: ActivityRecord = {
    id: createId('act'),
    entityType: params.entityType,
    entityId: params.entityId,
    eventId: params.eventId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: params.action,
    details: params.details,
    createdAt: nowIso(),
  };

  crmStore.setState((prev) => ({
    ...prev,
    activities: [entry, ...prev.activities].slice(0, 200),
  }));
}
