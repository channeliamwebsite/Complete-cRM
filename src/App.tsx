/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { LoginScreen, SetPasswordScreen } from './components/auth/LoginScreen';
import { AppShell } from './components/layout/AppShell';
import { AnalyticsPage } from './components/modules/AnalyticsPage';
import { AttendeesPage } from './components/modules/AttendeesPage';
import { BadgesPage } from './components/modules/BadgesPage';
import { CampaignsPage } from './components/modules/CampaignsPage';
import { CommunicationsPage } from './components/modules/CommunicationsPage';
import { ContactsPage } from './components/modules/ContactsPage';
import { EventsPage } from './components/modules/EventsPage';
import { IntegrationsPage } from './components/modules/IntegrationsPage';
import { LeadsPage } from './components/modules/LeadsPage';
import { OverviewPage } from './components/modules/OverviewPage';
import { PaymentsPage } from './components/modules/PaymentsPage';
import { QrScannerPage } from './components/modules/QrScannerPage';
import { RegistrationsPage } from './components/modules/RegistrationsPage';
import { SettingsPage } from './components/modules/SettingsPage';
import { TeamPage } from './components/modules/TeamPage';
import { WorkspacesPage } from './components/modules/WorkspacesPage';
import { CategoryDirectoryPage } from './components/modules/CategoryDirectoryPage';
import { ToastProvider } from './components/ui/CrmUi';
import { BACKEND_CONFIG_ERROR } from './lib/backend';
import { authService } from './services/authService';
import { NavModuleId, UserAccount } from './types/crm';

authService.initServerAuth();

function CRMWorkspace() {
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(() =>
    authService.getCurrentUser()
  );
  const [authResolved, setAuthResolved] = useState(authService.isPreviewMode());

  useEffect(
    () =>
      authService.onAuthChange((u) => {
        setCurrentUser(u);
        setAuthResolved(true);
        if (u) setActiveModule((m) => (authService.canAccessModule(m, u) ? m : authService.getDefaultModuleForUser(u)));
      }),
    []
  );
  const [activeModule, setActiveModule] = useState<NavModuleId>(() =>
    authService.getDefaultModuleForUser(authService.getCurrentUser())
  );
  const [selectedEventId, setSelectedEventId] = useState<string>('ALL');
  const [pendingCreateTarget, setPendingCreateTarget] = useState<
    'add_lead' | 'add_contact' | 'create_event' | 'add_registration' | null
  >(null);

  // Enforce RBAC module guard whenever user role changes
  useEffect(() => {
    if (currentUser && !authService.canAccessModule(activeModule, currentUser)) {
      setActiveModule(authService.getDefaultModuleForUser(currentUser));
    }
  }, [currentUser, activeModule]);

  if (!authResolved) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-slate-500">Checking sign-in…</div>
    );
  }

  if (currentUser && authService.isPasswordSetupRequired()) {
    return <SetPasswordScreen user={currentUser} />;
  }

  if (!currentUser) {
    return (
      <LoginScreen
        onAuthenticated={(user) => {
          setCurrentUser(user);
          setActiveModule(authService.getDefaultModuleForUser(user));
        }}
      />
    );
  }

  const handleQuickAction = (
    action: 'add_lead' | 'add_contact' | 'create_event' | 'add_registration'
  ) => {
    setPendingCreateTarget(action);
    if (action === 'add_lead') setActiveModule('leads');
    if (action === 'add_contact') setActiveModule('contacts');
    if (action === 'create_event') setActiveModule('events');
    if (action === 'add_registration') setActiveModule('registrations');
  };

  const renderModule = () => {
    if (!authService.canAccessModule(activeModule, currentUser)) {
      return (
        <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-sm text-red-800">
          Access restricted for your current role.
        </div>
      );
    }

    switch (activeModule) {
      case 'overview':
        return (
          <OverviewPage
            selectedEventId={selectedEventId}
            onNavigate={setActiveModule}
            onOpenQuickAction={handleQuickAction}
          />
        );
      case 'workspaces':
        return <WorkspacesPage />;
      case 'sponsors':
        return <CategoryDirectoryPage category="Sponsor" selectedEventId={selectedEventId} />;
      case 'speakers':
        return <CategoryDirectoryPage category="Speaker" selectedEventId={selectedEventId} />;
      case 'events':
        return (
          <EventsPage
            selectedEventId={selectedEventId}
            onSelectEventId={setSelectedEventId}
            externalCreateTrigger={pendingCreateTarget === 'create_event'}
            onClearExternalTrigger={() => setPendingCreateTarget(null)}
          />
        );
      case 'registrations':
        return (
          <RegistrationsPage
            selectedEventId={selectedEventId}
            externalCreateTrigger={pendingCreateTarget === 'add_registration'}
            onClearExternalTrigger={() => setPendingCreateTarget(null)}
          />
        );
      case 'leads':
        return (
          <LeadsPage
            selectedEventId={selectedEventId}
            externalCreateTrigger={pendingCreateTarget === 'add_lead'}
            onClearExternalTrigger={() => setPendingCreateTarget(null)}
          />
        );
      case 'contacts':
        return (
          <ContactsPage
            externalCreateTrigger={pendingCreateTarget === 'add_contact'}
            onClearExternalTrigger={() => setPendingCreateTarget(null)}
          />
        );
      case 'attendees':
        return <AttendeesPage selectedEventId={selectedEventId} />;
      case 'scanner':
        return <QrScannerPage selectedEventId={selectedEventId} />;
      case 'badges':
        return <BadgesPage selectedEventId={selectedEventId} />;
      case 'campaigns':
        return <CampaignsPage selectedEventId={selectedEventId} />;
      case 'communications':
        return <CommunicationsPage selectedEventId={selectedEventId} />;
      case 'payments':
        return <PaymentsPage selectedEventId={selectedEventId} />;
      case 'analytics':
        return <AnalyticsPage selectedEventId={selectedEventId} />;
      case 'integrations':
        return <IntegrationsPage />;
      case 'team':
        return <TeamPage />;
      case 'settings':
        return <SettingsPage />;
      default:
        return null;
    }
  };

  return (
    <AppShell
      activeModule={activeModule}
      onSelectModule={(mod) => {
        setPendingCreateTarget(null);
        setActiveModule(mod);
      }}
      selectedEventId={selectedEventId}
      onSelectEventId={setSelectedEventId}
      currentUser={currentUser}
      onSwitchUser={(u) => {
        setCurrentUser(u);
        if (!authService.canAccessModule(activeModule, u)) {
          setActiveModule(authService.getDefaultModuleForUser(u));
        }
      }}
      onLogout={() => {
        void authService.logout().then(() => setCurrentUser(null));
      }}
    >
      {renderModule()}
    </AppShell>
  );
}

/** Shown instead of the CRM when the build has no Supabase configuration. No data, no demo fallback. */
function BackendConfigError() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
      <div role="alert" className="max-w-lg rounded-lg border border-red-200 bg-white p-6 shadow-sm">
        <h1 className="text-base font-semibold text-red-800 font-display">CRM backend not configured</h1>
        <p className="mt-2 text-sm text-slate-700">{BACKEND_CONFIG_ERROR}</p>
        <p className="mt-3 text-xs text-slate-500">
          No records are shown until the CRM is connected to its Supabase database. See DEPLOYMENT.md.
        </p>
      </div>
    </div>
  );
}

export default function App() {
  if (BACKEND_CONFIG_ERROR) return <BackendConfigError />;
  return (
    <ToastProvider>
      <CRMWorkspace />
    </ToastProvider>
  );
}
