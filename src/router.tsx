import { createRouter as createTanStackRouter, Link } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'

function DefaultNotFound() {
  return (
    <div className="mx-auto max-w-lg px-6 py-16 text-center">
      <p className="text-sm font-medium uppercase tracking-wide text-slate-500">
        404
      </p>
      <h1 className="mt-2 text-2xl font-semibold text-white">Page not found</h1>
      <p className="mt-3 text-slate-400">
        That URL does not match any route. Quotes live under{' '}
        <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-sm">
          /quotes
        </code>
        , not{' '}
        <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-sm">
          /quote
        </code>
        .
      </p>
      <Link
        to="/"
        className="mt-8 inline-block rounded-lg bg-[var(--color-accent)] px-5 py-2.5 text-sm font-medium text-white hover:bg-[var(--color-accent-hover)]"
      >
        Back to home
      </Link>
    </div>
  )
}

export function createRouter() {
  return createTanStackRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: 'intent',
    defaultNotFoundComponent: DefaultNotFound,
  })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createRouter>
  }
}
