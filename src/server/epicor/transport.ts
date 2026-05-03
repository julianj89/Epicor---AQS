function sleep(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms))
}

function readMaxConcurrent(): number {
  const n = Number.parseInt(process.env.EPICOR_MAX_CONCURRENT ?? '5', 10)
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 50) : 5
}

function readMinIntervalMs(): number {
  const n = Number.parseInt(process.env.EPICOR_MIN_INTERVAL_MS ?? '0', 10)
  return Number.isFinite(n) && n > 0 ? Math.min(n, 60_000) : 0
}

function read429MaxRetries(): number {
  const n = Number.parseInt(process.env.EPICOR_GET_429_MAX_RETRIES ?? '2', 10)
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 5) : 2
}

let activeEpicorRequests = 0
const epicorWaitQueue: (() => void)[] = []

async function acquireEpicorSlot(): Promise<void> {
  const max = readMaxConcurrent()
  if (activeEpicorRequests < max) {
    activeEpicorRequests++
    return
  }
  await new Promise<void>((resolve) => {
    epicorWaitQueue.push(resolve)
  })
  activeEpicorRequests++
}

function releaseEpicorSlot(): void {
  activeEpicorRequests--
  const next = epicorWaitQueue.shift()
  if (next) next()
}

let spacingChain = Promise.resolve()
let nextGapEligibleAt = 0

async function enqueueSpacingGap(): Promise<void> {
  const minI = readMinIntervalMs()
  if (minI <= 0) return

  const run = spacingChain.then(async () => {
    const wait = Math.max(0, nextGapEligibleAt - Date.now())
    if (wait > 0) await sleep(wait)
    nextGapEligibleAt = Date.now() + minI
  })
  spacingChain = run.catch(() => {})
  await run
}

function parseRetryAfterMs(res: Response): number | null {
  const h = res.headers.get('Retry-After')
  if (!h) return null
  const sec = Number.parseInt(h, 10)
  if (Number.isFinite(sec) && sec >= 0) return Math.min(sec * 1000, 120_000)
  const when = Date.parse(h)
  if (Number.isFinite(when)) return Math.min(Math.max(0, when - Date.now()), 120_000)
  return null
}

/**
 * Bounded concurrency, optional minimum spacing between request starts,
 * and GET retries on HTTP 429. POST is not auto-retried (avoid duplicate writes).
 */
export async function executeEpicorRequest(
  url: string,
  init: RequestInit,
): Promise<Response> {
  await enqueueSpacingGap()
  await acquireEpicorSlot()
  try {
    const method = (init.method ?? 'GET').toUpperCase()
    const max429 = read429MaxRetries()

    const doFetch = () => fetch(url, init)

    let res = await doFetch()

    if (method === 'GET' && res.status === 429) {
      let attempt = 0
      while (res.status === 429 && attempt < max429) {
        const delay = parseRetryAfterMs(res) ?? 1000 * (attempt + 1)
        await sleep(Math.min(delay, 60_000))
        res = await doFetch()
        attempt++
      }
    }

    return res
  } finally {
    releaseEpicorSlot()
  }
}
