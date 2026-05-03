import { useState } from 'react'
import {
  createFileRoute,
  Link,
  redirect,
  useRouter,
} from '@tanstack/react-router'
import { getSessionFn } from '~/server/auth-server'
import {
  createQuoteFn,
  exportQuotesCsvFn,
  listQuotesFn,
} from '~/server/quote-server'
import { formatEur } from '~/lib/money'
import { emptyQuoteDetailSearch, emptyQuotesListSearch } from '~/lib/quote-detail-search'

const quoteSearchSchema = {
  status: undefined as
    | 'draft'
    | 'pending_approval'
    | 'approved'
    | 'syncing'
    | 'rejected'
    | 'synced'
    | undefined,
  customerQuery: undefined as string | undefined,
  from: undefined as string | undefined,
  to: undefined as string | undefined,
  sort: 'updated_desc' as
    | 'updated_desc'
    | 'updated_asc'
    | 'total_desc'
    | 'total_asc',
}

export const Route = createFileRoute('/quotes/')({
  validateSearch: (raw: Record<string, unknown>) => ({
    status:
      typeof raw.status === 'string' &&
      [
        'draft',
        'pending_approval',
        'approved',
        'syncing',
        'rejected',
        'synced',
      ].includes(raw.status)
        ? (raw.status as (typeof quoteSearchSchema)['status'])
        : undefined,
    customerQuery:
      typeof raw.customerQuery === 'string' ? raw.customerQuery : undefined,
    from: typeof raw.from === 'string' ? raw.from : undefined,
    to: typeof raw.to === 'string' ? raw.to : undefined,
    sort:
      typeof raw.sort === 'string' &&
      ['updated_desc', 'updated_asc', 'total_desc', 'total_asc'].includes(
        raw.sort,
      )
        ? (raw.sort as (typeof quoteSearchSchema)['sort'])
        : 'updated_desc',
  }),
  beforeLoad: async () => {
    const user = await getSessionFn()
    if (!user) throw redirect({ to: '/login' })
  },
  loaderDeps: ({ search }) => ({ search }),
  loader: async ({ deps }) => {
    const user = await getSessionFn()
    if (!user) throw redirect({ to: '/login' })
    const { search } = deps
    const quotes = await listQuotesFn({
      data: {
        status: search.status,
        customerQuery: search.customerQuery,
        from: search.from,
        to: search.to,
        sort: search.sort,
        limit: 200,
      },
    })
    return { quotes, user }
  },
  component: QuotesListPage,
})

function QuotesListPage() {
  const { quotes, user } = Route.useLoaderData()
  const search = Route.useSearch()
  const router = useRouter()
  const [cust, setCust] = useState(search.customerQuery ?? '')
  const [from, setFrom] = useState(search.from ?? '')
  const [to, setTo] = useState(search.to ?? '')

  function applyFilters() {
    void router.navigate({
      to: '/quotes',
      search: {
        status: search.status,
        customerQuery: cust.trim() || undefined,
        from: from.trim() || undefined,
        to: to.trim() || undefined,
        sort: search.sort,
      },
    })
  }

  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Quotes</h1>
        <div className="flex flex-wrap gap-2">
          <CreateQuoteButton />
          {user.role === 'sales_manager' || user.role === 'admin' ? (
            <ExportCsvButton search={search} />
          ) : null}
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-end gap-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-2)] p-4">
        <label className="text-sm">
          <span className="block text-slate-400">Status</span>
          <select
            value={search.status ?? ''}
            onChange={(e) => {
              const v = e.target.value
              void router.navigate({
                to: '/quotes',
                search: {
                  ...search,
                  status:
                    v === ''
                      ? undefined
                      : (v as NonNullable<typeof search.status>),
                },
              })
            }}
            className="mt-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-white"
          >
            <option value="">All</option>
            <option value="draft">Draft</option>
            <option value="pending_approval">Pending approval</option>
            <option value="approved">Approved</option>
            <option value="syncing">Syncing</option>
            <option value="synced">Synced</option>
            <option value="rejected">Rejected</option>
          </select>
        </label>
        <label className="min-w-[10rem] flex-1 text-sm">
          <span className="block text-slate-400">Customer contains</span>
          <input
            value={cust}
            onChange={(e) => setCust(e.target.value)}
            className="mt-1 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-white"
          />
        </label>
        <label className="text-sm">
          <span className="block text-slate-400">From</span>
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="mt-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-white"
          />
        </label>
        <label className="text-sm">
          <span className="block text-slate-400">To</span>
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="mt-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-white"
          />
        </label>
        <label className="text-sm">
          <span className="block text-slate-400">Sort</span>
          <select
            value={search.sort}
            onChange={(e) => {
              void router.navigate({
                to: '/quotes',
                search: {
                  ...search,
                  sort: e.target.value as typeof search.sort,
                },
              })
            }}
            className="mt-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-white"
          >
            <option value="updated_desc">Updated (newest)</option>
            <option value="updated_asc">Updated (oldest)</option>
            <option value="total_desc">Total (high)</option>
            <option value="total_asc">Total (low)</option>
          </select>
        </label>
        <button
          type="button"
          onClick={() => void applyFilters()}
          className="rounded-md bg-slate-600 px-3 py-2 text-sm text-white hover:bg-slate-500"
        >
          Apply filters
        </button>
      </div>

      <div className="mt-6 space-y-2">
        {quotes.map((q) => (
          <Link
            key={q.id}
            to="/quotes/$quoteId"
            params={{ quoteId: q.id }}
            search={{ ...emptyQuoteDetailSearch }}
            className="block rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-2)] p-4 hover:border-slate-600"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-white">
                {q.customerName || q.customerNum || 'New quote'}
              </span>
              <span className="rounded-full bg-slate-800 px-2 py-0.5 text-xs uppercase text-slate-300">
                {q.status}
              </span>
            </div>
            <p className="mt-1 text-sm text-slate-400">
              Total: {formatEur(q.total ?? 0)} · Updated{' '}
              {new Date(q.updatedAt).toLocaleString()}
            </p>
          </Link>
        ))}
        {quotes.length === 0 ? (
          <p className="text-slate-500">No quotes yet. Create one to begin.</p>
        ) : null}
      </div>
    </div>
  )
}

function CreateQuoteButton() {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  async function create() {
    setPending(true)
    try {
      const q = await createQuoteFn({ data: {} })
      await router.invalidate()
      router.navigate({
        to: '/quotes/$quoteId',
        params: { quoteId: q.id },
        search: { ...emptyQuoteDetailSearch },
      })
    } finally {
      setPending(false)
    }
  }
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => void create()}
      className="rounded-md bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
    >
      {pending ? 'Creating…' : 'New quote'}
    </button>
  )
}

function ExportCsvButton({
  search,
}: {
  search: ReturnType<typeof Route.useSearch>
}) {
  const [pending, setPending] = useState(false)
  return (
    <button
      type="button"
      disabled={pending}
      onClick={async () => {
        setPending(true)
        try {
          const { csv } = await exportQuotesCsvFn({
            data: {
              status: search.status,
              customerQuery: search.customerQuery,
              from: search.from,
              to: search.to,
              sort: search.sort,
              limit: 2000,
            },
          })
          const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = `quotes-export.csv`
          a.click()
          URL.revokeObjectURL(url)
        } finally {
          setPending(false)
        }
      }}
      className="rounded-md border border-[var(--color-border)] px-3 py-2 text-sm text-slate-200 hover:bg-slate-800 disabled:opacity-50"
    >
      {pending ? '…' : 'Export CSV'}
    </button>
  )
}
