import { useEffect, useState } from 'react';
import { crmStore } from '../services/persistenceAdapter';
import { CRMDatabaseState } from '../types/crm';

export function useCrmStore(): CRMDatabaseState {
  const [state, setState] = useState<CRMDatabaseState>(() => crmStore.getState());

  useEffect(() => {
    return crmStore.subscribe(() => {
      setState(crmStore.getState());
    });
  }, []);

  return state;
}
