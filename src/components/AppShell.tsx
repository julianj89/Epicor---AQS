import { Link, useRouter } from '@tanstack/react-router'
import {
  BarChart3,
  FileText,
  LayoutDashboard,
  LogOut,
  Package,
  Settings,
  ShieldCheck,
} from 'lucide-react'
import { logoutFn } from '~/server/auth-server'
import type { SessionUser } from '~/server/auth-server'

type Props = {
  user: SessionUser | null
  children: React.ReactNode
}

export function AppShell({ user, children }: Props) {
  const router = useRouter()

  async function handleLogout() {
    await logoutFn()
    await router.invalidate()
    router.navigate({ to: '/' })
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-[var(--color-border)] bg-[var(--color-surface-2)]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <Link to="/" className="font-semibold tracking-tight text-white">
            AQS Quoting
          </Link>
          <nav className="flex flex-wrap items-center gap-1 text-sm">
            <NavLink to="/" icon={<LayoutDashboard className="size-4" />}>
              Home
            </NavLink>
            {user ? (
              <>
                <NavLink to="/catalog" icon={<Package className="size-4" />}>
                  Catalog
                </NavLink>
                <NavLink to="/quotes" icon={<FileText className="size-4" />}>
                  Quotes
                </NavLink>
                {(user.role === 'sales_manager' || user.role === 'admin') && (
                  <>
                    <NavLink
                      to="/insights"
                      icon={<BarChart3 className="size-4" />}
                    >
                      Insights
                    </NavLink>
                    <NavLink
                      to="/approvals"
                      icon={<ShieldCheck className="size-4" />}
                    >
                      Approvals
                    </NavLink>
                  </>
                )}
                {user.role === 'admin' && (
                  <NavLink to="/settings" icon={<Settings className="size-4" />}>
                    Settings
                  </NavLink>
                )}
              </>
            ) : null}
          </nav>
          <div className="flex items-center gap-2">
            {user ? (
              <>
                <span className="hidden text-xs text-slate-400 sm:inline">
                  {user.email}
                </span>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="flex items-center gap-1 rounded-md border border-[var(--color-border)] px-2 py-1 text-xs text-slate-300 hover:bg-slate-800"
                >
                  <LogOut className="size-3.5" />
                  Sign out
                </button>
              </>
            ) : (
              <Link
                to="/login"
                className="rounded-md bg-[var(--color-accent)] px-3 py-1.5 text-sm font-medium text-white hover:bg-[var(--color-accent-hover)]"
              >
                Sign in
              </Link>
            )}
          </div>
        </div>
      </header>
      <main className="flex-1">{children}</main>
    </div>
  )
}

function NavLink({
  to,
  children,
  icon,
}: {
  to: string
  children: React.ReactNode
  icon: React.ReactNode
}) {
  return (
    <Link
      to={to}
      className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-slate-300 hover:bg-slate-800 hover:text-white [&.active]:bg-slate-800 [&.active]:text-white"
      activeProps={{ className: 'active' }}
    >
      {icon}
      {children}
    </Link>
  )
}
