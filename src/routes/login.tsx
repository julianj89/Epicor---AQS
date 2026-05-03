import { useState } from 'react'
import { createFileRoute, Link, useRouter } from '@tanstack/react-router'
import { getAuthConfigFn, loginFn } from '~/server/auth-server'

export const Route = createFileRoute('/login')({
  loader: async () => getAuthConfigFn(),
  component: LoginPage,
})

function LoginPage() {
  const router = useRouter()
  const auth = Route.useLoaderData()
  const [signInId, setSignInId] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const idLabel =
    auth.mode === 'local' ? 'Email' : 'Epicor user ID or email'
  const idInputType = auth.mode === 'local' ? 'email' : 'text'
  const idAutoComplete = auth.mode === 'local' ? 'email' : 'username'

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setPending(true)
    try {
      const result = await loginFn({ data: { signInId, password } })
      if (!result.ok) {
        setError(result.error)
        return
      }
      await router.invalidate()
      router.navigate({ to: '/' })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="mx-auto max-w-md p-6">
      <h1 className="text-2xl font-semibold">Sign in</h1>
      <form onSubmit={onSubmit} className="mt-6 space-y-4">
        <label className="block">
          <span className="text-sm text-slate-400">{idLabel}</span>
          <input
            type={idInputType}
            required
            autoComplete={idAutoComplete}
            value={signInId}
            onChange={(e) => setSignInId(e.target.value)}
            className="mt-1 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-2 text-white"
          />
        </label>
        <label className="block">
          <span className="text-sm text-slate-400">Password</span>
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-2 text-white"
          />
        </label>
        {error ? (
          <p className="text-sm text-red-400" role="alert">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={pending}
          className="w-full rounded-md bg-[var(--color-accent)] py-2 font-medium text-white hover:bg-[var(--color-accent-hover)] disabled:opacity-50"
        >
          {pending ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      {auth.registrationAllowed ? (
        <p className="mt-4 text-center text-sm text-slate-500">
          No account?{' '}
          <Link to="/register" className="text-[var(--color-accent)] hover:underline">
            Register
          </Link>
        </p>
      ) : (
        <p className="mt-4 text-center text-sm text-slate-500">
          Registration is disabled. Use your Epicor credentials or contact an admin.
        </p>
      )}
    </div>
  )
}
