import { useState } from 'react'
import {
  createFileRoute,
  Link,
  redirect,
  useRouter,
} from '@tanstack/react-router'
import { formatEur } from '~/lib/money'
import { emptyQuotesListSearch } from '~/lib/quote-detail-search'
import { searchCatalogFn } from '~/server/catalog-server'
import { getSessionFn } from '~/server/auth-server'

export const Route = createFileRoute('/catalog')({
  beforeLoad: async () => {
    const user = await getSessionFn()
    if (!user) throw redirect({ to: '/login' })
  },
  component: CatalogPage,
})

function CatalogPage() {
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<
    Awaited<ReturnType<typeof searchCatalogFn>>['items']
  >([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [targetQuoteId, setTargetQuoteId] = useState('')
  const router = useRouter()

  const quoteIdOk =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      targetQuoteId.trim(),
    )

  async function search() {
    setLoading(true)
    setError(null)
    try {
      const res = await searchCatalogFn({ data: { q, take: 80 } })
      if ('error' in res && res.error === 'not_configured') {
        setRows([])
        setError(
          'Epicor is not configured. Set EPICOR_BASE_URL, EPICOR_COMPANY_ID, and EPICOR_API_KEY.',
        )
        return
      }
      setRows(res.items ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Search failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="mx-auto max-w-5xl p-6">
      <h1 className="text-2xl font-semibold">Catalog</h1>
      <p className="mt-2 text-slate-400">
        Search parts from Epicor (PartSvc or BAQ based on Settings).
      </p>
      <div className="mt-4 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] p-3">
        <p className="text-sm text-slate-300">Open row on a quote</p>
        <p className="mt-1 text-xs text-slate-500">
          Paste a quote UUID from the address bar on the quote page. Each result
          row can link there with catalog fields prefilled.
        </p>
        <label className="mt-2 block">
          <span className="text-xs text-slate-500">Target quote ID</span>
          <input
            value={targetQuoteId}
            onChange={(e) => setTargetQuoteId(e.target.value)}
            placeholder="00000000-0000-0000-0000-000000000000"
            className="mt-1 w-full max-w-xl rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 font-mono text-sm text-white"
          />
        </label>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Part number or description"
          className="min-w-[240px] flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-2 text-white"
        />
        <button
          type="button"
          onClick={() => void search()}
          disabled={loading}
          className="rounded-md bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--color-accent-hover)] disabled:opacity-50"
        >
          {loading ? 'Searching…' : 'Search'}
        </button>
        <button
          type="button"
          onClick={() =>
            router.navigate({ to: '/quotes', search: { ...emptyQuotesListSearch } })
          }
          className="rounded-md border border-[var(--color-border)] px-4 py-2 text-sm text-slate-200"
        >
          Go to quotes
        </button>
      </div>
      {error ? (
        <p className="mt-4 text-sm text-amber-300" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mt-6 overflow-x-auto rounded-lg border border-[var(--color-border)]">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[var(--color-border)] bg-[var(--color-surface-2)]">
            <tr>
              <th className="p-3 font-medium">Part</th>
              <th className="p-3 font-medium">Description</th>
              <th className="p-3 font-medium">Type</th>
              <th className="p-3 font-medium">Price</th>
              <th className="p-3 font-medium">Kit</th>
              <th className="p-3 font-medium">Quote</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={`${r.PartNum}-${r.isKit}`}
                className="border-b border-[var(--color-border)]/60"
              >
                <td className="p-3 font-mono text-white">{r.PartNum}</td>
                <td className="p-3 text-slate-300">{r.PartDescription}</td>
                <td className="p-3 text-slate-400">{r.TypeCode}</td>
                <td className="p-3 text-slate-300 tabular-nums">
                  {typeof r.UnitPrice === 'number'
                    ? formatEur(r.UnitPrice)
                    : '—'}
                </td>
                <td className="p-3 text-slate-400">{r.isKit ? 'Yes' : 'No'}</td>
                <td className="p-3">
                  {quoteIdOk ? (
                    <Link
                      to="/quotes/$quoteId"
                      params={{ quoteId: targetQuoteId.trim() }}
                      search={{
                        catalogPartNum: r.PartNum,
                        catalogDescription: r.PartDescription ?? '',
                        catalogUnitPrice:
                          typeof r.UnitPrice === 'number'
                            ? r.UnitPrice
                            : undefined,
                        catalogIsKit: r.isKit,
                        catalogTypeCode: r.TypeCode ?? '',
                      }}
                      className="text-[var(--color-accent)] hover:underline"
                    >
                      Add on quote
                    </Link>
                  ) : (
                    <span className="text-xs text-slate-600">Set quote ID</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && !loading ? (
          <p className="p-6 text-center text-slate-500">
            No results. Configure Epicor or run a search.
          </p>
        ) : null}
      </div>
    </div>
  )
}
