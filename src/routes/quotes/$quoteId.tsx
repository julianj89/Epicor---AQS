import { useEffect, useMemo, useRef, useState } from 'react'
import {
  createFileRoute,
  Link,
  redirect,
  useRouter,
} from '@tanstack/react-router'
import { getSessionFn } from '~/server/auth-server'
import {
  searchCatalogFn,
  searchCustomersFn,
  type CatalogPartRow,
  type CustomerSearchRow,
} from '~/server/catalog-server'
import { emptyQuoteDetailSearch, emptyQuotesListSearch } from '~/lib/quote-detail-search'
import { formatEur } from '~/lib/money'
import {
  duplicateQuoteFn,
  getQuoteFn,
  getQuotePdfFn,
  importQuoteFromEpicorFn,
  listAssignableAgentsFn,
  listEpicorSyncLogForQuoteFn,
  pushQuoteToEpicorFn,
  replaceQuoteLinesFn,
  submitQuoteFn,
  updateQuoteHeaderFn,
} from '~/server/quote-server'

export const Route = createFileRoute('/quotes/$quoteId')({
  loader: async ({ params }) => {
    const user = await getSessionFn()
    if (!user) throw redirect({ to: '/login' })
    const quoteData = await getQuoteFn({ data: { id: params.quoteId } })
    const syncData = await listEpicorSyncLogForQuoteFn({
      data: { quoteId: params.quoteId },
    })
    const agentsData = await listAssignableAgentsFn()
    return {
      user,
      ...quoteData,
      syncLog: syncData.entries,
      assignableAgents: agentsData.agents,
    }
  },
  validateSearch: (raw: Record<string, unknown>) => {
    const catalogPartNum =
      typeof raw.catalogPartNum === 'string' ? raw.catalogPartNum : undefined
    const catalogDescription =
      typeof raw.catalogDescription === 'string'
        ? raw.catalogDescription
        : undefined
    const catalogTypeCode =
      typeof raw.catalogTypeCode === 'string' ? raw.catalogTypeCode : undefined
    let catalogUnitPrice: number | undefined
    if (raw.catalogUnitPrice != null && raw.catalogUnitPrice !== '') {
      const n = Number(raw.catalogUnitPrice)
      if (!Number.isNaN(n)) catalogUnitPrice = n
    }
    const catalogIsKit =
      raw.catalogIsKit === true ||
      raw.catalogIsKit === 'true' ||
      raw.catalogIsKit === '1'
    return {
      catalogPartNum,
      catalogDescription,
      catalogUnitPrice,
      catalogIsKit,
      catalogTypeCode,
    }
  },
  component: QuoteDetailPage,
})

type SyncLogEntry = {
  id: string
  quoteId: string
  status: 'pending' | 'success' | 'error'
  errorMessage: string | null
  epicorQuoteNum: string | null
  createdAt: Date
  requestPayload: object | null
  responsePayload: object | null
}

type LineDraft = {
  partNum: string
  description: string
  quantity: number
  unitPrice: number
  discountLinePct: number
  isKit: boolean
  typeCode: string
  revisionNum: string
  uomCode: string
  pricePerCode: string
}

function emptyLineDraft(): LineDraft {
  return {
    partNum: '',
    description: '',
    quantity: 1,
    unitPrice: 0,
    discountLinePct: 0,
    isKit: false,
    typeCode: '',
    revisionNum: '',
    uomCode: '',
    pricePerCode: '',
  }
}

function lineDraftFromCatalogSearch(search: {
  catalogPartNum?: string
  catalogDescription?: string
  catalogUnitPrice?: number
  catalogIsKit?: boolean
  catalogTypeCode?: string
}): LineDraft {
  return {
    partNum: search.catalogPartNum?.trim() ?? '',
    description: search.catalogDescription?.trim() ?? '',
    quantity: 1,
    unitPrice: search.catalogUnitPrice ?? 0,
    discountLinePct: 0,
    isKit: search.catalogIsKit ?? false,
    typeCode: search.catalogTypeCode?.trim() ?? '',
    revisionNum: '',
    uomCode: '',
    pricePerCode: '',
  }
}

function QuoteDetailPage() {
  const { user, quote, lines, syncLog, assignableAgents } =
    Route.useLoaderData()
  const params = Route.useParams()
  const search = Route.useSearch()
  const router = useRouter()
  const deepLinkKey = useRef<string | null>(null)
  const [customerNum, setCustomerNum] = useState(quote.customerNum ?? '')
  const [customerName, setCustomerName] = useState(quote.customerName ?? '')
  const [customerCity, setCustomerCity] = useState(quote.customerCity ?? '')
  const [customerTerms, setCustomerTerms] = useState(
    quote.customerTerms ?? '',
  )
  const [assignedAgentId, setAssignedAgentId] = useState(
    quote.assignedAgentId ?? '',
  )
  const [discountQuotePct, setDiscountQuotePct] = useState(
    quote.discountQuotePct,
  )
  const [notes, setNotes] = useState(quote.notes ?? '')
  const [lineDiscountsEnabled, setLineDiscountsEnabled] = useState(
    quote.lineDiscountsEnabled ?? true,
  )
  const [quoteLevelDiscountEnabled, setQuoteLevelDiscountEnabled] = useState(
    quote.quoteLevelDiscountEnabled ?? true,
  )
  const [draftLines, setDraftLines] = useState<LineDraft[]>(() =>
    lines.map((l) => ({
      partNum: l.partNum,
      description: l.description ?? '',
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      discountLinePct: l.discountLinePct,
      isKit: l.isKit,
      typeCode: l.typeCode ?? '',
      revisionNum: l.revisionNum ?? '',
      uomCode: l.uomCode ?? '',
      pricePerCode: l.pricePerCode ?? '',
    })),
  )
  const [partQ, setPartQ] = useState('')
  const [partHits, setPartHits] = useState<CatalogPartRow[]>([])
  const [partApplyTarget, setPartApplyTarget] = useState<'new' | number>(
    'new',
  )
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [custQ, setCustQ] = useState('')
  const [custHits, setCustHits] = useState<CustomerSearchRow[]>([])
  const [epicorImportNum, setEpicorImportNum] = useState(
    quote.epicorQuoteNum ?? '',
  )
  const [syncOpen, setSyncOpen] = useState(false)
  const [expandedSyncIds, setExpandedSyncIds] = useState<Set<string>>(
    () => new Set(),
  )

  const canEdit = quote.status !== 'synced' && quote.status !== 'syncing'
  const canImportEpicor =
    canEdit && (quote.status === 'draft' || quote.status === 'rejected')
  const canPdf = quote.status === 'approved' || quote.status === 'synced'
  const canAssignAgent =
    assignableAgents.length > 0 &&
    (user.role === 'sales_manager' || user.role === 'admin')

  useEffect(() => {
    setCustomerNum(quote.customerNum ?? '')
    setCustomerName(quote.customerName ?? '')
    setCustomerCity(quote.customerCity ?? '')
    setCustomerTerms(quote.customerTerms ?? '')
    setAssignedAgentId(quote.assignedAgentId ?? '')
    setDiscountQuotePct(quote.discountQuotePct)
    setNotes(quote.notes ?? '')
    setLineDiscountsEnabled(quote.lineDiscountsEnabled ?? true)
    setQuoteLevelDiscountEnabled(quote.quoteLevelDiscountEnabled ?? true)
    setEpicorImportNum(quote.epicorQuoteNum ?? '')
    setDraftLines(
      lines.map((l) => ({
        partNum: l.partNum,
        description: l.description ?? '',
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        discountLinePct: l.discountLinePct,
        isKit: l.isKit,
        typeCode: l.typeCode ?? '',
        revisionNum: l.revisionNum ?? '',
        uomCode: l.uomCode ?? '',
        pricePerCode: l.pricePerCode ?? '',
      })),
    )
  }, [quote, lines])

  useEffect(() => {
    const k = search.catalogPartNum?.trim()
    if (!k) return
    const dedupe = `${k}|${search.catalogDescription ?? ''}|${search.catalogUnitPrice ?? ''}`
    if (deepLinkKey.current === dedupe) return
    deepLinkKey.current = dedupe
    const row = lineDraftFromCatalogSearch({
      catalogPartNum: search.catalogPartNum,
      catalogDescription: search.catalogDescription,
      catalogUnitPrice: search.catalogUnitPrice,
      catalogIsKit: search.catalogIsKit,
      catalogTypeCode: search.catalogTypeCode,
    })
    setDraftLines((prev) => [...prev, row])
    void router.navigate({
      to: '/quotes/$quoteId',
      params: { quoteId: params.quoteId },
      search: { ...emptyQuoteDetailSearch },
      replace: true,
    })
  }, [
    search.catalogPartNum,
    search.catalogDescription,
    search.catalogUnitPrice,
    search.catalogIsKit,
    search.catalogTypeCode,
    params.quoteId,
    router,
  ])

  async function findParts() {
    setErr(null)
    try {
      const r = await searchCatalogFn({ data: { q: partQ, take: 50 } })
      if ('error' in r && r.error === 'not_configured') {
        setPartHits([])
        return
      }
      setPartHits(r.items ?? [])
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Part search failed')
    }
  }

  function applyCatalogRow(row: CatalogPartRow) {
    const nextLine: LineDraft = {
      partNum: row.PartNum,
      description: row.PartDescription ?? '',
      quantity: 1,
      unitPrice: typeof row.UnitPrice === 'number' ? row.UnitPrice : 0,
      discountLinePct: 0,
      isKit: row.isKit,
      typeCode: row.TypeCode ?? '',
      revisionNum: '',
      uomCode: '',
      pricePerCode: '',
    }
    if (partApplyTarget === 'new') {
      setDraftLines((prev) => [...prev, nextLine])
    } else {
      setDraftLines((prev) => {
        const copy = [...prev]
        const i = partApplyTarget
        if (i >= 0 && i < copy.length) copy[i] = nextLine
        return copy
      })
    }
  }

  async function findCustomers() {
    setErr(null)
    try {
      const r = await searchCustomersFn({ data: { q: custQ, take: 30 } })
      if ('error' in r && r.error === 'not_configured') {
        setCustHits([])
        return
      }
      setCustHits(r.customers ?? [])
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Customer search failed')
    }
  }

  async function saveHeader() {
    setErr(null)
    try {
      await updateQuoteHeaderFn({
        data: {
          id: params.quoteId,
          customerNum,
          customerName,
          customerCity: customerCity.trim() || null,
          customerTerms: customerTerms.trim() || null,
          discountQuotePct,
          notes,
          lineDiscountsEnabled,
          quoteLevelDiscountEnabled,
          assignedAgentId: canAssignAgent
            ? assignedAgentId === ''
              ? null
              : assignedAgentId
            : undefined,
        },
      })
      setMsg('Saved header.')
      await router.invalidate()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Error')
    }
  }

  async function saveLines() {
    setErr(null)
    try {
      await replaceQuoteLinesFn({
        data: {
          quoteId: params.quoteId,
          lines: draftLines.map((l) => ({
            partNum: l.partNum,
            description: l.description || undefined,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            discountLinePct: l.discountLinePct,
            isKit: l.isKit,
            typeCode: l.typeCode.trim() || null,
            revisionNum: l.revisionNum.trim() || null,
            uomCode: l.uomCode.trim() || null,
            pricePerCode: l.pricePerCode.trim() || null,
          })),
        },
      })
      setMsg('Lines updated.')
      await router.invalidate()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Error')
    }
  }

  async function submit() {
    setErr(null)
    try {
      const res = await submitQuoteFn({ data: { quoteId: params.quoteId } })
      setMsg(`Submitted — ${res.status}`)
      await router.invalidate()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Error')
    }
  }

  async function pushEpicor() {
    setErr(null)
    try {
      const res = await pushQuoteToEpicorFn({ data: { quoteId: params.quoteId } })
      setMsg(`Synced. Epicor quote: ${res.epicorQuoteNum ?? 'n/a'}`)
      await router.invalidate()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Error')
    }
  }

  async function duplicateQuote() {
    setErr(null)
    try {
      const q = await duplicateQuoteFn({ data: { quoteId: params.quoteId } })
      await router.invalidate()
      router.navigate({
        to: '/quotes/$quoteId',
        params: { quoteId: q.id },
        search: { ...emptyQuoteDetailSearch },
      })
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Error')
    }
  }

  async function importFromEpicor() {
    setErr(null)
    const num = epicorImportNum.trim()
    if (!num) {
      setErr('Enter an Epicor quote number')
      return
    }
    try {
      await importQuoteFromEpicorFn({
        data: { epicorQuoteNum: num, quoteId: params.quoteId },
      })
      setMsg('Imported from Epicor.')
      await router.invalidate()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Error')
    }
  }

  async function downloadPdf() {
    setErr(null)
    try {
      const r = await getQuotePdfFn({ data: { id: params.quoteId } })
      const binary = atob(r.pdfBase64)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      const blob = new Blob([bytes], { type: 'application/pdf' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = r.filename
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Error')
    }
  }

  const totals = useMemo(() => {
    let sub = 0
    for (const l of draftLines) {
      const d = lineDiscountsEnabled
        ? Math.min(100, Math.max(0, l.discountLinePct))
        : 0
      const lineNet = l.quantity * l.unitPrice * (1 - d / 100)
      sub += lineNet
    }
    const dq = quoteLevelDiscountEnabled
      ? Math.min(100, Math.max(0, discountQuotePct))
      : 0
    const total = sub * (1 - dq / 100)
    return { sub, total }
  }, [
    draftLines,
    discountQuotePct,
    lineDiscountsEnabled,
    quoteLevelDiscountEnabled,
  ])

  return (
    <div className="mx-auto max-w-4xl p-6">
      <Link
        to="/quotes"
        search={{ ...emptyQuotesListSearch }}
        className="text-sm text-[var(--color-accent)] hover:underline"
      >
        ← All quotes
      </Link>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Quote</h1>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-slate-800 px-3 py-1 text-xs uppercase text-slate-300">
            {quote.status}
          </span>
          <button
            type="button"
            onClick={() => void duplicateQuote()}
            className="rounded-md border border-[var(--color-border)] px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
          >
            Duplicate quote
          </button>
          {canPdf ? (
            <button
              type="button"
              onClick={() => void downloadPdf()}
              className="rounded-md border border-slate-500 px-3 py-1.5 text-xs text-white hover:bg-slate-800"
            >
              Download PDF
            </button>
          ) : null}
        </div>
      </div>

      <div className="mt-6 grid gap-4 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-2)] p-4 md:grid-cols-2">
        <label className="block md:col-span-2">
          <span className="text-sm text-slate-400">Customer #</span>
          <input
            disabled={!canEdit}
            value={customerNum}
            onChange={(e) => setCustomerNum(e.target.value)}
            className="mt-1 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-white disabled:opacity-60"
          />
        </label>
        <label className="block md:col-span-2">
          <span className="text-sm text-slate-400">Customer name</span>
          <input
            disabled={!canEdit}
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            className="mt-1 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-white disabled:opacity-60"
          />
        </label>
        <label className="block">
          <span className="text-sm text-slate-400">Customer city</span>
          <input
            disabled={!canEdit}
            value={customerCity}
            onChange={(e) => setCustomerCity(e.target.value)}
            className="mt-1 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-white disabled:opacity-60"
          />
        </label>
        <label className="block">
          <span className="text-sm text-slate-400">Terms code</span>
          <input
            disabled={!canEdit}
            value={customerTerms}
            onChange={(e) => setCustomerTerms(e.target.value)}
            className="mt-1 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-white disabled:opacity-60"
          />
        </label>
        {canAssignAgent ? (
          <label className="block md:col-span-2">
            <span className="text-sm text-slate-400">Assigned sales rep</span>
            <select
              value={assignedAgentId}
              onChange={(e) => setAssignedAgentId(e.target.value)}
              className="mt-1 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-white"
            >
              <option value="">— Unassigned —</option>
              {assignableAgents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.email}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <div className="md:col-span-2 rounded-md border border-dashed border-[var(--color-border)] p-3">
          <p className="text-sm text-slate-400">Look up from Epicor</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <input
              value={custQ}
              onChange={(e) => setCustQ(e.target.value)}
              placeholder="Search customer"
              className="min-w-[200px] flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm text-white"
            />
            <button
              type="button"
              onClick={() => void findCustomers()}
              className="rounded-md bg-slate-700 px-3 py-2 text-sm text-white"
            >
              Search
            </button>
          </div>
          {custHits.length > 0 ? (
            <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto text-sm">
              {custHits.map((c) => (
                <li key={c.CustNum}>
                  <button
                    type="button"
                    className="w-full rounded px-2 py-1 text-left text-slate-200 hover:bg-slate-800"
                    onClick={() => {
                      setCustomerNum(c.CustNum)
                      setCustomerName(c.Name ?? '')
                      setCustomerCity(c.City ?? '')
                      setCustomerTerms(c.TermsCode ?? '')
                    }}
                  >
                    <span className="font-mono">{c.CustNum}</span>
                    {c.Name ? ` — ${c.Name}` : null}
                    {c.City ? (
                      <span className="block text-xs text-slate-500">
                        {c.City}
                        {c.TermsCode ? ` · Terms: ${c.TermsCode}` : null}
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        {canImportEpicor ? (
          <div className="md:col-span-2 rounded-md border border-dashed border-slate-600/50 p-3">
            <p className="text-sm text-slate-400">Import lines from Epicor</p>
            <p className="mt-1 text-xs text-slate-500">
              Replaces all lines on this quote. Use for draft or rejected quotes only.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <input
                value={epicorImportNum}
                onChange={(e) => setEpicorImportNum(e.target.value)}
                placeholder="Epicor quote #"
                className="min-w-[160px] flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm text-white"
              />
              <button
                type="button"
                onClick={() => void importFromEpicor()}
                className="rounded-md bg-slate-700 px-3 py-2 text-sm text-white"
              >
                Import from Epicor
              </button>
            </div>
          </div>
        ) : null}
        <div className="md:col-span-2 flex flex-col gap-3 rounded-md border border-dashed border-slate-600/50 p-3">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Discounts on this quote
          </p>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={lineDiscountsEnabled}
              onChange={(e) => setLineDiscountsEnabled(e.target.checked)}
            />
            <span className="text-sm text-slate-300">
              Apply line-level discounts (per-line %)
            </span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={quoteLevelDiscountEnabled}
              onChange={(e) => setQuoteLevelDiscountEnabled(e.target.checked)}
            />
            <span className="text-sm text-slate-300">
              Apply quote-level discount
            </span>
          </label>
        </div>
        <label className="block">
          <span className="text-sm text-slate-400">Quote-level discount %</span>
          <input
            type="number"
            disabled={!canEdit || !quoteLevelDiscountEnabled}
            min={0}
            max={100}
            step={0.1}
            value={discountQuotePct}
            onChange={(e) => setDiscountQuotePct(Number(e.target.value))}
            className="mt-1 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-white disabled:opacity-60"
          />
        </label>
        <label className="block md:col-span-2">
          <span className="text-sm text-slate-400">Notes</span>
          <textarea
            disabled={!canEdit}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            className="mt-1 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-white disabled:opacity-60"
          />
        </label>
        <div className="md:col-span-2 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!canEdit}
            onClick={() => void saveHeader()}
            className="rounded-md bg-slate-700 px-3 py-2 text-sm text-white disabled:opacity-50"
          >
            Save header
          </button>
        </div>
      </div>

      <h2 className="mt-10 text-lg font-medium">Lines</h2>
      <div className="mt-3 rounded-md border border-dashed border-[var(--color-border)] p-3">
        <p className="text-sm text-slate-400">Parts from Epicor catalog</p>
        <p className="mt-1 text-xs text-slate-500">
          Search hits apply to a new line or replace the line you select.
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500">Apply to:</span>
          <select
            disabled={!canEdit}
            value={partApplyTarget === 'new' ? 'new' : String(partApplyTarget)}
            onChange={(e) => {
              const v = e.target.value
              setPartApplyTarget(v === 'new' ? 'new' : Number(v))
            }}
            className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm text-white"
          >
            <option value="new">New line</option>
            {draftLines.map((_, i) => (
              <option key={i} value={String(i)}>
                Line {i + 1} (replace)
              </option>
            ))}
          </select>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <input
            value={partQ}
            onChange={(e) => setPartQ(e.target.value)}
            placeholder="Part # or description"
            className="min-w-[200px] flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm text-white"
          />
          <button
            type="button"
            onClick={() => void findParts()}
            className="rounded-md bg-slate-700 px-3 py-2 text-sm text-white"
          >
            Search catalog
          </button>
        </div>
        {partHits.length > 0 ? (
          <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-sm">
            {partHits.map((r) => (
              <li key={`${r.PartNum}-${r.isKit}`}>
                <button
                  type="button"
                  disabled={!canEdit}
                  className="w-full rounded px-2 py-1 text-left text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                  onClick={() => applyCatalogRow(r)}
                >
                  <span className="font-mono text-white">{r.PartNum}</span>
                  {r.PartDescription ? ` — ${r.PartDescription}` : null}
                  {typeof r.UnitPrice === 'number'
                    ? ` · ${formatEur(r.UnitPrice)}`
                    : null}
                  {r.TypeCode ? ` · ${r.TypeCode}` : null}
                  {r.isKit ? ' · kit' : null}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className="mt-4 space-y-3">
        {draftLines.map((line, idx) => (
          <div
            key={idx}
            className="space-y-2 rounded-md border border-[var(--color-border)] p-3"
          >
            <div className="grid gap-2 md:grid-cols-6">
              <input
                placeholder="Part #"
                disabled={!canEdit}
                value={line.partNum}
                onChange={(e) => {
                  const next = [...draftLines]
                  next[idx] = { ...line, partNum: e.target.value }
                  setDraftLines(next)
                }}
                className="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm"
              />
              <input
                placeholder="Description"
                disabled={!canEdit}
                value={line.description}
                onChange={(e) => {
                  const next = [...draftLines]
                  next[idx] = { ...line, description: e.target.value }
                  setDraftLines(next)
                }}
                className="md:col-span-2 rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm"
              />
              <input
                type="number"
                placeholder="Qty"
                disabled={!canEdit}
                value={line.quantity}
                onChange={(e) => {
                  const next = [...draftLines]
                  next[idx] = { ...line, quantity: Number(e.target.value) }
                  setDraftLines(next)
                }}
                className="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm"
              />
              <input
                type="number"
                placeholder="Unit price (€)"
                disabled={!canEdit}
                value={line.unitPrice}
                onChange={(e) => {
                  const next = [...draftLines]
                  next[idx] = { ...line, unitPrice: Number(e.target.value) }
                  setDraftLines(next)
                }}
                className="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm"
              />
              <input
                type="number"
                placeholder="Line disc %"
                disabled={!canEdit || !lineDiscountsEnabled}
                value={line.discountLinePct}
                onChange={(e) => {
                  const next = [...draftLines]
                  next[idx] = {
                    ...line,
                    discountLinePct: Number(e.target.value),
                  }
                  setDraftLines(next)
                }}
                className="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm"
              />
            </div>
            <div className="grid gap-2 md:grid-cols-6">
              <input
                placeholder="Type code"
                disabled={!canEdit}
                value={line.typeCode}
                onChange={(e) => {
                  const next = [...draftLines]
                  next[idx] = { ...line, typeCode: e.target.value }
                  setDraftLines(next)
                }}
                className="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm"
              />
              <input
                placeholder="Revision"
                disabled={!canEdit}
                value={line.revisionNum}
                onChange={(e) => {
                  const next = [...draftLines]
                  next[idx] = { ...line, revisionNum: e.target.value }
                  setDraftLines(next)
                }}
                className="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm"
              />
              <input
                placeholder="UOM"
                disabled={!canEdit}
                value={line.uomCode}
                onChange={(e) => {
                  const next = [...draftLines]
                  next[idx] = { ...line, uomCode: e.target.value }
                  setDraftLines(next)
                }}
                className="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm"
              />
              <input
                placeholder="Price per (e.g. E)"
                disabled={!canEdit}
                value={line.pricePerCode}
                onChange={(e) => {
                  const next = [...draftLines]
                  next[idx] = { ...line, pricePerCode: e.target.value }
                  setDraftLines(next)
                }}
                className="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm"
              />
              <label className="flex items-center gap-2 text-sm text-slate-300 md:col-span-2">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={line.isKit}
                  onChange={(e) => {
                    const next = [...draftLines]
                    next[idx] = { ...line, isKit: e.target.checked }
                    setDraftLines(next)
                  }}
                />
                Kit line
              </label>
            </div>
          </div>
        ))}
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => setDraftLines([...draftLines, emptyLineDraft()])}
          className="text-sm text-[var(--color-accent)] hover:underline disabled:opacity-50"
        >
          + Add line
        </button>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => void saveLines()}
          className="rounded-md bg-slate-700 px-3 py-2 text-sm text-white disabled:opacity-50"
        >
          Save lines
        </button>
        <p className="text-sm text-slate-400">
          Subtotal {formatEur(totals.sub)} · Total {formatEur(totals.total)}
        </p>
      </div>

      <div className="mt-10 flex flex-wrap gap-3">
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => void submit()}
          className="rounded-md bg-amber-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          Submit for approval / finalize
        </button>
        <button
          type="button"
          disabled={quote.status !== 'approved'}
          onClick={() => void pushEpicor()}
          className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          Push to Epicor
        </button>
      </div>

      <div className="mt-10 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-2)] p-4">
        <button
          type="button"
          onClick={() => setSyncOpen((o) => !o)}
          className="flex w-full items-center justify-between text-left text-sm font-medium text-white"
        >
          <span>Epicor sync history</span>
          <span className="text-slate-400">{syncOpen ? '▼' : '▶'}</span>
        </button>
        {syncOpen ? (
          <ul className="mt-3 space-y-2 text-sm">
            {syncLog.length === 0 ? (
              <li className="text-slate-500">No sync attempts yet.</li>
            ) : (
              syncLog.map((e: SyncLogEntry) => (
                <li
                  key={e.id}
                  className="rounded border border-[var(--color-border)] bg-slate-950/40 p-2"
                >
                  <div className="flex flex-wrap justify-between gap-2 text-slate-300">
                    <span>{new Date(e.createdAt).toLocaleString()}</span>
                    <span className="uppercase">{e.status}</span>
                  </div>
                  {e.epicorQuoteNum ? (
                    <p className="mt-1 text-xs text-slate-400">
                      Epicor # {e.epicorQuoteNum}
                    </p>
                  ) : null}
                  {e.errorMessage ? (
                    <p className="mt-1 text-xs text-red-400">{e.errorMessage}</p>
                  ) : null}
                  <button
                    type="button"
                    className="mt-1 text-xs text-[var(--color-accent)] hover:underline"
                    onClick={() => {
                      setExpandedSyncIds((prev) => {
                        const n = new Set(prev)
                        if (n.has(e.id)) n.delete(e.id)
                        else n.add(e.id)
                        return n
                      })
                    }}
                  >
                    {expandedSyncIds.has(e.id) ? 'Hide payloads' : 'Show payloads'}
                  </button>
                  {expandedSyncIds.has(e.id) ? (
                    <pre className="mt-2 max-h-48 overflow-auto rounded bg-slate-950 p-2 text-[10px] text-slate-400">
                      {JSON.stringify(
                        { request: e.requestPayload, response: e.responsePayload },
                        null,
                        2,
                      )}
                    </pre>
                  ) : null}
                </li>
              ))
            )}
          </ul>
        ) : null}
      </div>

      {msg ? <p className="mt-4 text-sm text-green-400">{msg}</p> : null}
      {err ? (
        <p className="mt-4 text-sm text-red-400" role="alert">
          {err}
        </p>
      ) : null}
    </div>
  )
}
