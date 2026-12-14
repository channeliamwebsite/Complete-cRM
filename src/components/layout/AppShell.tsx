import React, { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Building2,
  Handshake,
  Mic,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  CreditCard,
  IdCard,
  LayoutDashboard,
  LogOut,
  Mail,
  Megaphone,
  Menu,
  Plug,
  QrCode,
  Settings,
  Shield,
  Target,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { authService, ROLE_LABELS } from '../../services/authService';
import { useCrmLoadStatus, useCrmStore } from '../../hooks/useCrmStore';
import { serverStore } from '../../services/persistenceAdapter';
import { workspaceScope } from '../../services/workspaceScope';
import { NavModuleId, UserAccount } from '../../types/crm';

export interface NavItemConfig {
  id: NavModuleId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const NAV_ITEMS: NavItemConfig[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'workspaces', label: 'Workspaces', icon: Building2 },
  { id: 'events', label: 'Events', icon: CalendarDays },
  { id: 'registrations', label: 'Registrations', icon: ClipboardList },
  { id: 'leads', label: 'Leads', icon: Target },
  { id: 'contacts', label: 'Contacts', icon: Users },
  { id: 'attendees', label: 'Attendees', icon: UserCheck },
  { id: 'scanner', label: 'QR Scanner', icon: QrCode },
  { id: 'badges', label: 'Badge Management', icon: IdCard },
  { id: 'sponsors', label: 'Sponsors', icon: Handshake },
  { id: 'speakers', label: 'Speakers', icon: Mic },
  { id: 'campaigns', label: 'Campaigns', icon: Megaphone },
  { id: 'communications', label: 'Communications', icon: Mail },
  { id: 'payments', label: 'Payments', icon: CreditCard },
  { id: 'analytics', label: 'Analytics & Reports', icon: BarChart3 },
  { id: 'integrations', label: 'Integrations', icon: Plug },
  { id: 'team', label: 'Team Management', icon: Shield },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function AppShell({
  activeModule,
  onSelectModule,
  selectedEventId,
  onSelectEventId,
  currentUser,
  onSwitchUser,
  onLogout,
  children,
}: {
  activeModule: NavModuleId;
  onSelectModule: (id: NavModuleId) => void;
  selectedEventId: string;
  onSelectEventId: (eventId: string) => void;
  currentUser: UserAccount;
  onSwitchUser: (user: UserAccount) => void;
  onLogout: () => void;
  children: React.ReactNode;
}) {
  const { events, users, workspaces } = useCrmStore();
  const [activeWs, setActiveWs] = useState(workspaceScope.get());
  useEffect(() => workspaceScope.subscribe(() => setActiveWs(workspaceScope.get())), []);
  const preview = authService.isPreviewMode();
  const loadStatus = useCrmLoadStatus();
  const failedTables = Object.entries(loadStatus.errors);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const visibleNavItems = NAV_ITEMS.filter((item) =>
    authService.canAccessModule(item.id, currentUser)
  );
  const activeItem = NAV_ITEMS.find((n) => n.id === activeModule);

  const renderNavList = (isMobile: boolean) => (
    <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-0.5">
      {visibleNavItems.map((item) => {
        const Icon = item.icon;
        const isActive = item.id === activeModule;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              onSelectModule(item.id);
              if (isMobile) setMobileOpen(false);
            }}
            title={collapsed && !isMobile ? item.label : undefined}
            className={`w-full flex items-center gap-3 rounded-md px-3 py-2 text-[13px] font-medium transition-colors whitespace-nowrap ${
              isActive
                ? 'bg-[#0F2544] text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-500'}`} />
            {(!collapsed || isMobile) && <span className="truncate">{item.label}</span>}
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] text-[#0F172A]">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`no-print hidden lg:flex flex-col border-r border-slate-200 bg-white shrink-0 transition-[width] duration-200 ${
          collapsed ? 'w-[68px]' : 'w-[248px]'
        }`}
      >
        <div className="h-14 flex items-center justify-between border-b border-slate-200 px-3.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-7 w-7 rounded bg-[#0F2544] text-white flex items-center justify-center font-display font-bold text-xs shrink-0">
              <span className="text-rose-300">S</span>P
            </div>
            {!collapsed && (
              <span className="font-display font-bold text-[15px] tracking-tight text-[#0F2544] truncate">
                ShePower 360
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        </div>

        {renderNavList(false)}

        {!collapsed && (
          <div className="border-t border-slate-200 px-4 py-3 text-[11px] text-slate-500">
            <div className="font-medium text-slate-700">Channeliam Events</div>
            <div>{preview ? 'Local Preview (demo data)' : 'Live · Supabase'}</div>
          </div>
        )}
      </aside>

      {/* Mobile Slide-Out Sidebar */}
      {mobileOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/45"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 flex w-72 max-w-[82vw] flex-col bg-white border-r border-slate-200 h-full">
            <div className="h-14 flex items-center justify-between border-b border-slate-200 px-4">
              <div className="flex items-center gap-2.5">
                <div className="h-7 w-7 rounded bg-[#0F2544] text-white flex items-center justify-center font-display font-bold text-xs">
                  <span className="text-rose-300">S</span>P
                </div>
                <span className="font-display font-bold text-base text-[#0F2544]">ShePower 360</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="rounded p-1.5 text-slate-500 hover:bg-slate-100"
                aria-label="Close menu"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {renderNavList(true)}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="no-print h-14 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 shrink-0 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden rounded-md p-2 text-slate-600 hover:bg-slate-100"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-slate-400">ShePower 360</span>
              <span className="hidden sm:inline text-slate-300">/</span>
              <h1 className="font-display font-semibold text-slate-900 truncate">
                {activeItem?.label || 'Workspace'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {/* Workspace selector (data isolation enforced server-side) */}
            {workspaces.length > 1 && (
              <select
                aria-label="Select workspace"
                value={activeWs}
                onChange={(e) => {
                  workspaceScope.set(e.target.value);
                  setActiveWs(e.target.value);
                  onSelectEventId('ALL');
                }}
                className="hidden sm:block rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-[#0F2544] focus:outline-none max-w-[170px]"
              >
                <option value="ALL">All Workspaces</option>
                {workspaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            )}
            {/* Global Event Context Selector */}
            <div className="hidden sm:flex items-center gap-2">
              <Activity className="h-3.5 w-3.5 text-slate-400" />
              <select
                aria-label="Select active event"
                value={selectedEventId}
                onChange={(e) => onSelectEventId(e.target.value)}
                className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-[#0F2544] focus:outline-none max-w-[220px]"
              >
                <option value="ALL">All Events ({events.length})</option>
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.name}
                  </option>
                ))}
              </select>
            </div>

            {/* User Profile & Role Switcher */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setProfileMenuOpen((o) => !o)}
                className="flex items-center gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-left hover:bg-slate-50 transition-colors"
              >
                <div className="h-6 w-6 rounded bg-[#0F2544] text-white flex items-center justify-center text-[11px] font-semibold shrink-0">
                  {currentUser.fullName
                    .split(' ')
                    .map((n) => n[0])
                    .join('')
                    .slice(0, 2)
                    .toUpperCase()}
                </div>
                <div className="hidden md:block leading-tight">
                  <div className="text-xs font-medium text-slate-900 whitespace-nowrap">
                    {currentUser.fullName}
                  </div>
                  <div className="text-[11px] text-slate-500 whitespace-nowrap">
                    {ROLE_LABELS[currentUser.role]}
                  </div>
                </div>
              </button>

              {profileMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setProfileMenuOpen(false)}
                  />
                  <div className="absolute right-0 mt-1.5 w-64 rounded-lg border border-slate-200 bg-white shadow-lg z-40 py-2">
                    <div className="px-3.5 py-2 border-b border-slate-100">
                      <p className="text-xs font-semibold text-slate-900">{currentUser.fullName}</p>
                      <p className="text-[11px] text-slate-500 truncate">{currentUser.email}</p>
                      <p className="text-[11px] font-medium text-[#B4235A] mt-0.5">
                        {ROLE_LABELS[currentUser.role]}
                      </p>
                    </div>
                    {preview && (
                    <div className="px-3.5 py-2 border-b border-slate-100">
                      <p className="text-[11px] font-medium text-slate-500 mb-1.5">
                        Switch Role Preview
                      </p>
                      <div className="space-y-1 max-h-44 overflow-y-auto">
                        {users
                          .filter((u) => u.status === 'Active')
                          .map((u) => (
                            <button
                              key={u.id}
                              type="button"
                              onClick={() => {
                                const res = authService.switchSessionUser(u.id);
                                if (res.success && res.user) {
                                  onSwitchUser(res.user);
                                }
                                setProfileMenuOpen(false);
                              }}
                              className={`w-full text-left rounded px-2 py-1 text-xs flex items-center justify-between ${
                                u.id === currentUser.id
                                  ? 'bg-[#0F2544]/10 text-[#0F2544] font-medium'
                                  : 'text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <span className="truncate">{u.fullName}</span>
                              <span className="text-[10px] text-slate-500 ml-2 shrink-0">
                                {ROLE_LABELS[u.role].split(' ')[0]}
                              </span>
                            </button>
                          ))}
                      </div>
                    </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        onLogout();
                      }}
                      className="w-full flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-red-600 hover:bg-red-50"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Sign Out to Login Screen
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Mobile Event Selector Bar */}
        <div className="no-print sm:hidden border-b border-slate-200 bg-white px-4 py-2 flex items-center justify-between gap-2">
          <span className="text-xs text-slate-500 shrink-0">Event Scope:</span>
          <select
            aria-label="Select active event mobile"
            value={selectedEventId}
            onChange={(e) => onSelectEventId(e.target.value)}
            className="flex-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-800"
          >
            <option value="ALL">All Events ({events.length})</option>
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.name}
              </option>
            ))}
          </select>
        </div>

        {preview && (
          <div className="no-print border-b border-amber-200 bg-amber-50 px-4 lg:px-6 py-1.5 text-[11px] text-amber-900">
            Local preview mode (development only): demo data in this browser. Production builds always use Supabase.
          </div>
        )}
        {!preview && loadStatus.loading && (
          <div role="status" className="no-print border-b border-slate-200 bg-slate-50 px-4 lg:px-6 py-1.5 text-[11px] text-slate-600 inline-flex items-center gap-2">
            <span className="h-3 w-3 rounded-full border-2 border-slate-300 border-t-slate-600 animate-spin" aria-hidden="true" />
            Loading CRM records from Supabase…
          </div>
        )}
        {!preview && failedTables.length > 0 && (
          <div role="alert" className="no-print border-b border-red-200 bg-red-50 px-4 lg:px-6 py-2 text-[11px] text-red-800 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              Some records could not be loaded, so these screens may be incomplete:{' '}
              {failedTables.map(([t, m]) => `${t} (${m})`).join('; ')}
            </span>
            <button type="button" onClick={() => serverStore?.retry()} className="rounded border border-red-300 bg-white px-2 py-0.5 font-medium hover:bg-red-100">
              Retry
            </button>
          </div>
        )}
        {!preview && loadStatus.writeError && (
          <div role="alert" className="no-print border-b border-red-200 bg-red-50 px-4 lg:px-6 py-2 text-[11px] text-red-800 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{loadStatus.writeError}. The screen shows what is stored in the database.</span>
            <button type="button" onClick={() => serverStore?.dismissWriteError()} className="rounded border border-red-300 bg-white px-2 py-0.5 font-medium hover:bg-red-100">
              Dismiss
            </button>
          </div>
        )}
        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
