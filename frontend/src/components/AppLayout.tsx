import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Building2,
  FileSpreadsheet,
  FolderKanban,
  Home,
  Landmark,
  LayoutDashboard,
  LogOut,
  MapPinned,
  Menu,
  MessageSquareText,
  PlugZap,
  Settings,
  X,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { BrandMark } from './BrandMark';
import { ThemeToggle } from './ThemeToggle';
import { cn } from '@/lib/utils';

const NAV_ITEMS = [
  { label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard },
  { label: 'Residential ROI', to: '/residential', icon: Home },
  { label: 'Commercial & BOQ', to: '/commercial', icon: Building2 },
  { label: 'Satellite Intelligence', to: '/satellite', icon: MapPinned },
  { label: 'AI Solar Analyst', to: '/chat', icon: MessageSquareText },
  { label: 'Saved Projects', to: '/projects', icon: FolderKanban },
  { label: 'Reports', to: '/reports', icon: FileSpreadsheet },
  { label: 'Govt Schemes', to: '/schemes', icon: Landmark },
  { label: 'Integrations', to: '/integrations', icon: PlugZap },
  { label: 'Profile & Settings', to: '/settings', icon: Settings },
];

export function AppLayout() {
  const { user, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const currentNav = NAV_ITEMS.find((n) => location.pathname.startsWith(n.to));

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-ink-surface border-r border-line">
      <div>
        <div className="flex h-16 items-center justify-between border-b border-line px-4">
          <Link to="/dashboard" onClick={() => setMobileOpen(false)}>
            <BrandMark />
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="rounded-lg p-1.5 text-ink-muted hover:bg-ink-mist hover:text-ink-text lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="p-3 space-y-1" aria-label="Primary">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                    isActive
                      ? 'bg-signal-600/10 text-signal-700 border border-signal-600/30 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
                      : 'text-ink-muted hover:bg-ink-mist hover:text-ink-text border border-transparent',
                  )
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
      </div>

      <div className="border-t border-line p-3 space-y-2">
        {user && (
          <div className="rounded-lg border border-line bg-ink-mist p-2.5">
            <p className="truncate text-xs font-semibold text-ink-text">{user.fullName}</p>
            <p className="truncate text-[11px] text-ink-faint">{user.email}</p>
            <div className="mt-1.5 flex items-center justify-between">
              <span className="badge-emerald uppercase">{user.category}</span>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-rose-600 dark:hover:text-rose-300"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-ink text-ink-text">
      {/* Desktop Fixed Sidebar */}
      <aside className="no-print hidden lg:block lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full">{sidebarContent}</aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="no-print sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-line bg-ink-surface/90 px-4 sm:px-6 backdrop-blur-md">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-ink-surface text-ink-muted hover:text-ink-text lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-ink-text">
                {currentNav?.label || 'Solariq Intelligence'}
              </p>
              <p className="hidden sm:block text-[11px] text-ink-faint">
                Virya Tech CleanTech Solar & Geospatial Platform
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle />
            <Link to="/residential" className="hidden md:inline-flex btn-outline py-1.5 px-3 text-xs">
              + Residential
            </Link>
            <Link to="/commercial" className="hidden md:inline-flex btn-outline py-1.5 px-3 text-xs">
              + Commercial
            </Link>
            <Link to="/satellite" className="hidden sm:inline-flex btn-secondary py-1.5 px-3 text-xs">
              Satellite Map
            </Link>
            <Link to="/chat" className="btn-primary py-1.5 px-3 text-xs">
              Ask AI
            </Link>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
