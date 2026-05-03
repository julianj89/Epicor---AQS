import { useState } from 'react'
import {
  createFileRoute,
  getRouteApi,
  Link,
  useRouter,
} from '@tanstack/react-router'
import {
  ArrowRight,
  FileText,
  Layers,
  Package,
  Shield,
  Zap,
} from 'lucide-react'
import { loginFn, getAuthConfigFn } from '~/server/auth-server'
import { emptyQuotesListSearch } from '~/lib/quote-detail-search'

const rootRoute = getRouteApi('__root__')

export const Route = createFileRoute('/')({
  loader: async () => ({
    auth: await getAuthConfigFn(),
  }),
  component: HomePage,
})

function formatRoleLabel(role: string) {
  if (role === 'sales') return 'Sales'
  if (role === 'sales_manager') return 'Sales manager'
  if (role === 'admin') return 'Admin'
  return role
}

function HomePage() {
  const { user } = rootRoute.useLoaderData()
  const { auth } = Route.useLoaderData()

  return (
    <div className="relative overflow-hidden">
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.12]"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 80% 50% at 50% -20%, rgb(59 130 246), transparent)',
        }}
      />
      <div className="relative mx-auto max-w-4xl px-4 py-10 sm:px-6 sm:py-14">
        <p className="text-xs font-medium uppercase tracking-widest text-slate-500">
          Sales workspace
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
          Epicor quoting
        </h1>
        <p className="mt-4 max-w-2xl text-lg leading-relaxed text-slate-400">
          Search parts and kits from Epicor, build quotes with line-level and
          quote-level discounts, route exceptions for manager approval, and push
          approved quotes to{' '}
          <code className="rounded-md bg-slate-800/80 px-2 py-0.5 font-mono text-sm text-sky-300">
            QuoteHdrSvc
          </code>
          .
        </p>

        <ul className="mt-8 grid gap-3 sm:grid-cols-3">
          {[
            {
              icon: Package,
              title: 'Live catalog',
              text: 'Parts & kits via BO or BAQ',
            },
            {
              icon: Shield,
              title: 'Controlled discounts',
              text: 'Per agent, line, and quote rules',
            },
            {
              icon: Zap,
              title: 'Epicor sync',
              text: 'One-click push when approved',
            },
          ].map(({ icon: Icon, title, text }) => (
            <li
              key={title}
              className="flex gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-2)]/80 p-4 backdrop-blur-sm"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-[var(--color-accent)]">
                <Icon className="size-5" aria-hidden />
              </span>
              <span>
                <span className="block font-medium text-slate-200">{title}</span>
                <span className="mt-0.5 block text-sm text-slate-500">{text}</span>
              </span>
            </li>
          ))}
        </ul>

        {user ? (
          <div className="mt-10 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-2)] p-6 shadow-lg shadow-black/20">
            <p className="text-sm text-slate-400">Signed in</p>
            <p className="mt-1 text-lg font-medium text-white">{user.email}</p>
            <p className="mt-0.5 text-sm text-slate-500">{formatRoleLabel(user.role)}</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link
                to="/catalog"
                className="inline-flex items-center gap-2 rounded-lg bg-[var(--color-accent)] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[var(--color-accent-hover)]"
              >
                <Layers className="size-4" aria-hidden />
                Catalog
              </Link>
              <Link
                to="/quotes"
                search={{ ...emptyQuotesListSearch }}
                className="inline-flex items-center gap-2 rounded-lg border border-[var(--color-border)] px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:bg-slate-800"
              >
                <FileText className="size-4" aria-hidden />
                Quotes
              </Link>
            </div>
          </div>
        ) : (
          <GuestActions registrationAllowed={auth.registrationAllowed} />
        )}
      </div>
    </div>
  )
}

function GuestActions({
  registrationAllowed,
}: {
  registrationAllowed: boolean
}) {
  const isDev = import.meta.env.DEV

  return (
    <div className="mt-10 space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link
          to="/login"
          className="inline-flex items-center gap-2 rounded-lg bg-[var(--color-accent)] px-5 py-2.5 text-sm font-medium text-white transition hover:bg-[var(--color-accent-hover)]"
        >
          Sign in
          <ArrowRight className="size-4" aria-hidden />
        </Link>
        {registrationAllowed ? (
        <Link
          to="/register"
          className="rounded-lg px-4 py-2.5 text-sm font-medium text-slate-400 underline-offset-4 hover:text-white hover:underline"
        >
          Create account
        </Link>
        ) : null}
      </div>

      {isDev ? <DevQuickLogin /> : null}
    </div>
  )
}

function DevQuickLogin() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setPending(true)
    try {
      const result = await loginFn({ data: { signInId: email, password } })
      if (!result.ok) {
        setError(result.error)
        return
      }
      await router.invalidate()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="max-w-md rounded-xl border border-dashed border-amber-600/40 bg-amber-950/20 p-5">
      <p className="text-xs font-semibold uppercase tracking-wide text-amber-500/90">
        Dev only
      </p>
      <p className="mt-1 text-sm text-slate-400">
        Quick sign-in without leaving this page. Hidden in production builds.
      </p>
      <form onSubmit={onSubmit} className="mt-4 space-y-3">
        <div>
          <label htmlFor="dev-email" className="sr-only">
            Email
          </label>
          <input
            id="dev-email"
            type="email"
            autoComplete="username"
            placeholder="Email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
          />
        </div>
        <div>
          <label htmlFor="dev-pass" className="sr-only">
            Password
          </label>
          <input
            id="dev-pass"
            type="password"
            autoComplete="current-password"
            placeholder="Password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
          />
        </div>
        {error ? (
          <p className="text-sm text-red-400" role="alert">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={pending}
          className="w-full rounded-lg bg-slate-700 py-2 text-sm font-medium text-white transition hover:bg-slate-600 disabled:opacity-50"
        >
          {pending ? 'Signing in…' : 'Quick sign in'}
        </button>
      </form>
    </div>
  )
}
