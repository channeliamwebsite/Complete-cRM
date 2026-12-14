import { useEffect, useMemo, useState } from 'react';
import { authService } from '../services/authService';
import { crmStore, serverStore } from '../services/persistenceAdapter';
import { LoadStatus } from '../services/supabaseStore';
import { scopeStateToWorkspace, workspaceScope } from '../services/workspaceScope';
import { CRMDatabaseState } from '../types/crm';

/**
 * Reactive CRM state, already filtered to the signed-in user's workspaces and
 * the active workspace selection. Use useRawCrmStore only where cross-workspace
 * data is genuinely needed (none of the module pages need it).
 */
export function useCrmStore(): CRMDatabaseState {
  const raw = useRawCrmStore();
  const [ws, setWs] = useState(workspaceScope.get());
  useEffect(() => workspaceScope.subscribe(() => setWs(workspaceScope.get())), []);
  const user = authService.getCurrentUser();
  return useMemo(() => scopeStateToWorkspace(raw, user, ws), [raw, user, ws]);
}

export function useRawCrmStore(): CRMDatabaseState {
  const [state, setState] = useState<CRMDatabaseState>(() => crmStore.getState());

  useEffect(() => {
    return crmStore.subscribe(() => {
      setState(crmStore.getState());
    });
  }, []);

  return state;
}

const IDLE: LoadStatus = { loading: false, errors: {}, writeError: '' };

/** Supabase load / save status for loading indicators and error messages. Idle in local preview. */
export function useCrmLoadStatus(): LoadStatus {
  const [status, setStatus] = useState<LoadStatus>(() => serverStore?.getLoadStatus() ?? IDLE);
  useEffect(() => {
    if (!serverStore) return;
    setStatus(serverStore.getLoadStatus());
    return serverStore.subscribe(() => setStatus(serverStore!.getLoadStatus()));
  }, []);
  return status;
}
