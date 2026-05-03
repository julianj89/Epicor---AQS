/**
 * Epicor Kinetic REST v2 — Erp.BO.QuoteSvc
 * Child entity set: `QuoteDtls` under `QuoteHeds(Company,QuoteNum)`.
 * Field names follow the ERP dataset; confirm against your site `$metadata` if needed.
 */

export function quoteHedODataKey(
  company: string,
  quoteNum: string | number,
): string {
  const c = String(company).replace(/'/g, "''")
  const qnStr = String(quoteNum)
  const qn = /^\d+$/.test(qnStr)
    ? Number(qnStr)
    : `'${qnStr.replace(/'/g, "''")}'`
  return `(Company='${c}',QuoteNum=${qn})`
}

function normalizeQuoteNum(
  parsed: Record<string, unknown> | null,
): string | number | null {
  if (!parsed) return null
  const v = parsed.QuoteNum ?? parsed.quoteNum
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.length > 0)
    return /^\d+$/.test(v) ? Number(v) : v
  return null
}

export function parseCustNumForEpicor(
  raw: string | null | undefined,
): number | string {
  if (raw == null || String(raw).trim() === '') return 0
  const digits = String(raw).replace(/\D/g, '')
  const n = parseInt(digits, 10)
  if (Number.isFinite(n) && n > 0) return n
  return String(raw).trim()
}

export type AppQuoteLine = {
  lineNumber: number
  partNum: string
  description: string | null
  quantity: number
  unitPrice: number
  discountLinePct: number
  isKit: boolean
  typeCode?: string | null
  revisionNum?: string | null
  uomCode?: string | null
  pricePerCode?: string | null
}

export function buildQuoteDtlPostBody(args: {
  company: string
  quoteNum: string | number
  line: AppQuoteLine
  lineDiscountsEnabled: boolean
}): Record<string, unknown> {
  const qn =
    typeof args.quoteNum === 'string' && /^\d+$/.test(args.quoteNum)
      ? Number(args.quoteNum)
      : args.quoteNum

  const body: Record<string, unknown> = {
    Company: args.company,
    QuoteNum: qn,
    QuoteLine: args.line.lineNumber,
    PartNum: args.line.partNum.trim(),
    SellingExpectedQty: args.line.quantity,
    DocDspUnitPrice: args.line.unitPrice,
    KitFlag: args.line.isKit,
  }

  const desc = (args.line.description ?? '').trim()
  if (desc) body.LineDesc = desc

  const rev = (args.line.revisionNum ?? '').trim()
  if (rev) body.RevisionNum = rev

  const disc = args.lineDiscountsEnabled
    ? Math.min(100, Math.max(0, args.line.discountLinePct))
    : 0
  if (disc > 0) body.DiscountPercent = disc

  const uom = (args.line.uomCode ?? '').trim()
  if (uom) body.SellingExpectedUM = uom

  const ppc = (args.line.pricePerCode ?? '').trim()
  if (ppc) body.PricePerCode = ppc

  return body
}

export type LinePushResult = {
  lineNumber: number
  ok: boolean
  status: number
  requestBody: Record<string, unknown>
  response: Record<string, unknown> | string
}

export type PushQuoteWithLinesResult = {
  ok: boolean
  epicorQuoteNum: string | null
  headerStatus: number
  headerRequest: Record<string, unknown>
  headerResponse: Record<string, unknown> | string
  lineResults: LinePushResult[]
}

/**
 * POST QuoteHed, then POST each QuoteDtl. On first line failure, attempts DELETE QuoteHed.
 */
export async function pushQuoteWithLines(args: {
  company: string
  epicorFetch: (path: string, init?: RequestInit) => Promise<Response>
  header: {
    CustNum: number | string
    EntryPerson: string
    QuoteComment: string
  }
  lines: AppQuoteLine[]
  lineDiscountsEnabled: boolean
}): Promise<PushQuoteWithLinesResult> {
  const { company, epicorFetch, header, lines, lineDiscountsEnabled } = args
  const base = `/api/v2/odata/${encodeURIComponent(company)}/Erp.BO.QuoteSvc`
  const hedPath = `${base}/QuoteHeds`

  const headerRequest: Record<string, unknown> = {
    Company: company,
    CustNum: header.CustNum,
    EntryPerson: header.EntryPerson,
    QuoteComment: header.QuoteComment,
  }

  const hedRes = await epicorFetch(hedPath, {
    method: 'POST',
    body: JSON.stringify(headerRequest),
  })
  const hedText = await hedRes.text()
  let hedParsed: Record<string, unknown> | string
  try {
    hedParsed = JSON.parse(hedText) as Record<string, unknown>
  } catch {
    hedParsed = hedText.slice(0, 500)
  }

  if (!hedRes.ok) {
    return {
      ok: false,
      epicorQuoteNum: null,
      headerStatus: hedRes.status,
      headerRequest,
      headerResponse: hedParsed,
      lineResults: [],
    }
  }

  const hedObj =
    typeof hedParsed === 'object' && hedParsed !== null && !Array.isArray(hedParsed)
      ? (hedParsed as Record<string, unknown>)
      : null
  const quoteNum = normalizeQuoteNum(hedObj)
  if (quoteNum == null) {
    return {
      ok: false,
      epicorQuoteNum: null,
      headerStatus: hedRes.status,
      headerRequest,
      headerResponse: hedParsed,
      lineResults: [],
    }
  }

  const epicorQuoteNum =
    typeof quoteNum === 'number' ? String(quoteNum) : quoteNum

  const lineResults: LinePushResult[] = []
  const dtlBase = `${base}/QuoteHeds${quoteHedODataKey(company, quoteNum)}/QuoteDtls`

  for (const line of lines) {
    const dtlBody = buildQuoteDtlPostBody({
      company,
      quoteNum,
      line,
      lineDiscountsEnabled,
    })
    const dtlRes = await epicorFetch(dtlBase, {
      method: 'POST',
      body: JSON.stringify(dtlBody),
    })
    const dtlText = await dtlRes.text()
    let dtlParsed: Record<string, unknown> | string
    try {
      dtlParsed = JSON.parse(dtlText) as Record<string, unknown>
    } catch {
      dtlParsed = dtlText.slice(0, 500)
    }
    lineResults.push({
      lineNumber: line.lineNumber,
      ok: dtlRes.ok,
      status: dtlRes.status,
      requestBody: dtlBody,
      response: dtlParsed,
    })
    if (!dtlRes.ok) {
      const delPath = `${base}/QuoteHeds${quoteHedODataKey(company, quoteNum)}`
      try {
        await epicorFetch(delPath, { method: 'DELETE' })
      } catch {
        /* best-effort rollback */
      }
      return {
        ok: false,
        epicorQuoteNum,
        headerStatus: hedRes.status,
        headerRequest,
        headerResponse: hedParsed,
        lineResults,
      }
    }
  }

  return {
    ok: true,
    epicorQuoteNum,
    headerStatus: hedRes.status,
    headerRequest,
    headerResponse: hedParsed,
    lineResults,
  }
}

export type FetchedEpicorQuote = {
  epicorQuoteNum: string
  customerNum: string | null
  notes: string | null
  lines: AppQuoteLine[]
}

function numOrZero(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '') {
    const n = parseFloat(v)
    return Number.isFinite(n) ? n : 0
  }
  return 0
}

/**
 * OData GET existing quote header + details from Erp.BO.QuoteSvc.
 */
export async function fetchQuoteFromEpicor(args: {
  company: string
  epicorFetch: (path: string, init?: RequestInit) => Promise<Response>
  quoteNum: string | number
}): Promise<FetchedEpicorQuote> {
  const { company, epicorFetch, quoteNum } = args
  const base = `/api/v2/odata/${encodeURIComponent(company)}/Erp.BO.QuoteSvc`
  const key = quoteHedODataKey(company, quoteNum)
  const hedUrl = `${base}/QuoteHeds${key}?$select=Company,QuoteNum,CustNum,QuoteComment`
  const hedRes = await epicorFetch(hedUrl)
  if (!hedRes.ok) {
    const t = await hedRes.text()
    throw new Error(`Quote header GET ${hedRes.status}: ${t.slice(0, 240)}`)
  }
  const hedJson = (await hedRes.json()) as Record<string, unknown>
  const qn = normalizeQuoteNum(hedJson)
  if (qn == null) throw new Error('Epicor response missing QuoteNum')
  const epicorQuoteNumStr =
    typeof qn === 'number' ? String(qn) : String(qn)

  const cust = hedJson.CustNum ?? hedJson.custNum
  const customerNum =
    cust == null || cust === ''
      ? null
      : typeof cust === 'number'
        ? String(cust)
        : String(cust)

  const notesRaw = hedJson.QuoteComment ?? hedJson.quoteComment
  const notes =
    notesRaw == null || notesRaw === ''
      ? null
      : String(notesRaw)

  const dtlUrl = `${base}/QuoteHeds${quoteHedODataKey(company, qn)}/QuoteDtls?$select=QuoteLine,PartNum,LineDesc,SellingExpectedQty,DocDspUnitPrice,DiscountPercent,KitFlag,RevisionNum,SellingExpectedUM,PricePerCode,TypeCode&$orderby=QuoteLine`
  const dtlRes = await epicorFetch(dtlUrl)
  if (!dtlRes.ok) {
    const t = await dtlRes.text()
    throw new Error(`Quote lines GET ${dtlRes.status}: ${t.slice(0, 240)}`)
  }
  const dtlJson = (await dtlRes.json()) as {
    value?: Record<string, unknown>[]
  }
  const lines: AppQuoteLine[] = []
  for (const r of dtlJson.value ?? []) {
    const ln = r.QuoteLine ?? r.quoteLine
    const lineNumber =
      typeof ln === 'number' && Number.isFinite(ln)
        ? ln
        : parseInt(String(ln ?? '0'), 10) || lines.length + 1
    const partNum = String(r.PartNum ?? r.partNum ?? '').trim()
    if (!partNum) continue
    const desc = r.LineDesc ?? r.lineDesc
    const qty = numOrZero(r.SellingExpectedQty ?? r.sellingExpectedQty)
    const price = numOrZero(r.DocDspUnitPrice ?? r.docDspUnitPrice)
    const disc = numOrZero(r.DiscountPercent ?? r.discountPercent)
    const kitRaw = r.KitFlag ?? r.kitFlag
    const isKit = kitRaw === true || kitRaw === 'Y' || kitRaw === 'y'
    const rev = r.RevisionNum ?? r.revisionNum
    const uom = r.SellingExpectedUM ?? r.sellingExpectedUM
    const ppc = r.PricePerCode ?? r.pricePerCode
    const tc = r.TypeCode ?? r.typeCode
    lines.push({
      lineNumber,
      partNum,
      description: desc != null ? String(desc) : null,
      quantity: qty > 0 ? qty : 1,
      unitPrice: Math.max(0, price),
      discountLinePct: Math.min(100, Math.max(0, disc)),
      isKit,
      typeCode: tc != null ? String(tc) : null,
      revisionNum: rev != null ? String(rev) : null,
      uomCode: uom != null ? String(uom) : null,
      pricePerCode: ppc != null ? String(ppc) : null,
    })
  }

  return {
    epicorQuoteNum: epicorQuoteNumStr,
    customerNum,
    notes,
    lines,
  }
}
