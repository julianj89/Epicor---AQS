import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { getSessionFn } from '~/server/auth-server'
import { getEpicorSettingsFn, updateEpicorSettingsFn, getDiscountAdminFn, upsertGlobalDiscountRuleFn, updateUserDiscountPolicyFn, listAppUsersFn, syncEpicorUsersFn, updateUserRoleFn, upsertAgentDiscountRuleFn, deleteAgentDiscountRuleFn } from '~/server/settings-server'
import { useEffect, useState } from 'react'
import { useRouter } from '@tanstack/react-router'

export const Route = createFileRoute('/settings')({
  beforeLoad: async () => {
    const user = await getSessionFn()
    if (!user) throw redirect({ to: '/login' })
    if (user.role !== 'admin') throw redirect({ to: '/' })
  },
  loader: async () => ({
    epicor: await getEpicorSettingsFn(),
    discount: await getDiscountAdminFn(),
    appUsers: await listAppUsersFn(),
  }),
  component: SettingsPage,
})

function SettingsPage() {
  const data = Route.useLoaderData()
  const router = useRouter()
  const row = data.epicor.row
  const [companyId, setCompanyId] = useState(row?.companyId ?? '')
  const [baseUrl, setBaseUrl] = useState(row?.baseUrl ?? '')
  const [useBoForCatalog, setUseBoForCatalog] = useState(
    row?.useBoForCatalog ?? true,
  )
  const [useBoForCustomers, setUseBoForCustomers] = useState(
    row?.useBoForCustomers ?? true,
  )
  const [baqItemsId, setBaqItemsId] = useState(row?.baqItemsId ?? '')
  const [baqKitsId, setBaqKitsId] = useState(row?.baqKitsId ?? '')
  const [baqCustomersId, setBaqCustomersId] = useState(row?.baqCustomersId ?? '')
  const [baqUsersId, setBaqUsersId] = useState(row?.baqUsersId ?? '')
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const gr = data.discount.globalRule
  const [gMin, setGMin] = useState(gr?.minPct ?? 0)
  const [gMax, setGMax] = useState(gr?.maxPct ?? 100)
  const [gApproveAbove, setGApproveAbove] = useState(() =>
    gr?.requiresApprovalAbove != null ? String(gr.requiresApprovalAbove) : '',
  )
  const [discountMsg, setDiscountMsg] = useState<string | null>(null)
  const [discountErr, setDiscountErr] = useState<string | null>(null)
  const [userSyncMsg, setUserSyncMsg] = useState<string | null>(null)
  const [userSyncErr, setUserSyncErr] = useState<string | null>(null)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setMsg(null)
    setErr(null)
    try {
      await updateEpicorSettingsFn({
        data: {
          companyId: companyId || null,
          baseUrl: baseUrl || null,
          useBoForCatalog,
          useBoForCustomers,
          baqItemsId: baqItemsId || null,
          baqKitsId: baqKitsId || null,
          baqCustomersId: baqCustomersId || null,
          baqUsersId: baqUsersId || null,
        },
      })
      setMsg('Saved.')
      await router.invalidate()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Save failed')
    }
  }

  async function saveGlobalDiscount(e: React.FormEvent) {
    e.preventDefault()
    setDiscountMsg(null)
    setDiscountErr(null)
    try {
      await upsertGlobalDiscountRuleFn({
        data: {
          minPct: Number(gMin),
          maxPct: Number(gMax),
          requiresApprovalAbove:
            gApproveAbove.trim() === ''
              ? null
              : Number(gApproveAbove),
        },
      })
      setDiscountMsg('Global discount rule saved.')
      await router.invalidate()
    } catch (e) {
      setDiscountErr(e instanceof Error ? e.message : 'Save failed')
    }
  }

  return (
    <div className="mx-auto max-w-2xl p-6">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <h2 className="mt-8 text-lg font-medium text-white">Epicor</h2>
      <p className="mt-2 text-sm text-slate-400">
        API credentials stay in Railway environment variables (
        <code className="rounded bg-slate-800 px-1">EPICOR_API_KEY</code>, etc.).
        Non-secret routing options are stored in Postgres.
      </p>
      <ul className="mt-3 list-inside list-disc text-xs text-slate-500">
        <li>Env API configured: {data.epicor.envApiConfigured ? 'yes' : 'no'}</li>
        {data.epicor.envBaseUrl ? (
          <li>
            Env base URL: <code>{data.epicor.envBaseUrl}</code>
          </li>
        ) : null}
      </ul>
      <form onSubmit={save} className="mt-6 space-y-4">
        <label className="block">
          <span className="text-sm text-slate-400">Company ID</span>
          <input
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            className="mt-1 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-2 text-white"
          />
        </label>
        <label className="block">
          <span className="text-sm text-slate-400">Public Epicor base URL</span>
          <input
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://your-site.epicorsaas.com"
            className="mt-1 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-2 text-white"
          />
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={useBoForCatalog}
            onChange={(e) => setUseBoForCatalog(e.target.checked)}
          />
          <span className="text-sm">Use Part BO for catalog</span>
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={useBoForCustomers}
            onChange={(e) => setUseBoForCustomers(e.target.checked)}
          />
          <span className="text-sm">Use Customer BO for customers</span>
        </label>
        <label className="block">
          <span className="text-sm text-slate-400">BAQ ID — items (optional)</span>
          <input
            value={baqItemsId}
            onChange={(e) => setBaqItemsId(e.target.value)}
            className="mt-1 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-2 text-white"
          />
        </label>
        <label className="block">
          <span className="text-sm text-slate-400">BAQ ID — kits (optional)</span>
          <input
            value={baqKitsId}
            onChange={(e) => setBaqKitsId(e.target.value)}
            className="mt-1 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-2 text-white"
          />
        </label>
        <label className="block">
          <span className="text-sm text-slate-400">BAQ ID — customers (optional)</span>
          <input
            value={baqCustomersId}
            onChange={(e) => setBaqCustomersId(e.target.value)}
            className="mt-1 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-2 text-white"
          />
        </label>
        <label className="block">
          <span className="text-sm text-slate-400">BAQ ID — users sync (optional)</span>
          <input
            value={baqUsersId}
            onChange={(e) => setBaqUsersId(e.target.value)}
            placeholder="Leave empty to use Ice.BO.UserFileSvc Users"
            className="mt-1 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-2 text-white"
          />
        </label>
        {msg ? <p className="text-sm text-green-400">{msg}</p> : null}
        {err ? <p className="text-sm text-red-400">{err}</p> : null}
        <button
          type="submit"
          className="rounded-md bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-white"
        >
          Save settings
        </button>
      </form>

      <h2 className="mt-12 text-lg font-medium text-white">App users &amp; roles</h2>
      <p className="mt-2 text-sm text-slate-400">
        Sync Epicor users using the service API key, then assign Sales, Sales manager, or Admin.
        Passwords for Epicor accounts are validated against Epicor at sign-in — they are not stored
        in this database.
      </p>
      <div className="mt-4">
        <button
          type="button"
          className="rounded-md bg-slate-600 px-3 py-2 text-sm font-medium text-white hover:bg-slate-500"
          onClick={async () => {
            setUserSyncErr(null)
            setUserSyncMsg(null)
            try {
              const r = await syncEpicorUsersFn()
              setUserSyncMsg(
                `Synced: ${r.created} created, ${r.updated} updated (${r.scanned} rows from Epicor).`,
              )
              await router.invalidate()
            } catch (e) {
              setUserSyncErr(e instanceof Error ? e.message : 'Sync failed')
            }
          }}
        >
          Sync users from Epicor
        </button>
        {userSyncMsg ? (
          <p className="mt-2 text-sm text-green-400">{userSyncMsg}</p>
        ) : null}
        {userSyncErr ? (
          <p className="mt-2 text-sm text-red-400">{userSyncErr}</p>
        ) : null}
      </div>
      <div className="mt-6 overflow-x-auto rounded-lg border border-[var(--color-border)]">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[var(--color-border)] bg-[var(--color-surface-2)]">
            <tr>
              <th className="p-3 font-medium">Sign-in id</th>
              <th className="p-3 font-medium">Epicor</th>
              <th className="p-3 font-medium">Source</th>
              <th className="p-3 font-medium">Role</th>
            </tr>
          </thead>
          <tbody>
            {data.appUsers.users.map((u) => (
              <AppUserRoleRow key={u.id} user={u} />
            ))}
          </tbody>
        </table>
        {data.appUsers.users.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">No users yet.</p>
        ) : null}
      </div>

      <h2 className="mt-12 text-lg font-medium text-white">Discount brackets</h2>
      <p className="mt-2 text-sm text-slate-400">
        Global rule sets the allowed range and optional high-discount approval. Per-user{' '}
        <strong>max %</strong> caps how much discount sales users may give without approval;{' '}
        <strong>min %</strong> means line and quote discounts (when enabled) must be at least that
        much, or the quote goes to approval. The effective floor is the higher of the user min and
        the global min %. Optional <strong>designated approver</strong> is shown on the approval
        queue; any <strong>sales manager</strong> or <strong>admin</strong> can still approve or reject in
        the app.
      </p>
      <form onSubmit={saveGlobalDiscount} className="mt-4 space-y-4 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-2)] p-4">
        <p className="text-sm text-slate-300">Global allowed range (min / max %)</p>
        <div className="flex flex-wrap gap-4">
          <label className="block">
            <span className="text-xs text-slate-500">Min %</span>
            <input
              type="number"
              min={0}
              max={100}
              step={0.5}
              value={gMin}
              onChange={(e) => setGMin(Number(e.target.value))}
              className="mt-1 block w-28 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-white"
            />
          </label>
          <label className="block">
            <span className="text-xs text-slate-500">Max %</span>
            <input
              type="number"
              min={0}
              max={100}
              step={0.5}
              value={gMax}
              onChange={(e) => setGMax(Number(e.target.value))}
              className="mt-1 block w-28 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-white"
            />
          </label>
          <label className="block">
            <span className="text-xs text-slate-500">Require approval above % (optional)</span>
            <input
              type="number"
              min={0}
              max={100}
              step={0.5}
              value={gApproveAbove}
              onChange={(e) => setGApproveAbove(e.target.value)}
              placeholder="e.g. 15"
              className="mt-1 block w-32 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-white"
            />
          </label>
        </div>
        {discountMsg ? <p className="text-sm text-green-400">{discountMsg}</p> : null}
        {discountErr ? <p className="text-sm text-red-400">{discountErr}</p> : null}
        <button
          type="submit"
          className="rounded-md bg-slate-600 px-3 py-2 text-sm font-medium text-white hover:bg-slate-500"
        >
          Save global rule
        </button>
      </form>

      <h3 className="mt-8 text-base font-medium text-slate-200">Agent discount rules</h3>
      <p className="mt-2 text-sm text-slate-400">
        Optional per-sales-user caps (tightens profile max/min). Combine with global rule and profile
        settings.
      </p>
      <AgentDiscountRulesSection
        rules={data.discount.agentRules}
        salesUsers={data.appUsers.users.filter((u) => u.role === 'sales')}
        router={router}
      />

      <h3 className="mt-8 text-base font-medium text-slate-200">User discount policy</h3>
      <div className="mt-2 overflow-x-auto rounded-lg border border-[var(--color-border)]">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[var(--color-border)] bg-[var(--color-surface-2)]">
            <tr>
              <th className="p-3 font-medium">User</th>
              <th className="p-3 font-medium">Min %</th>
              <th className="p-3 font-medium">Max %</th>
              <th className="p-3 font-medium">Designated approver</th>
              <th className="p-3 font-medium" />
            </tr>
          </thead>
          <tbody>
            {data.discount.users.map((u) => (
              <UserDiscountPolicyRow
                key={u.userId}
                userId={u.userId}
                email={u.email}
                initialMin={u.minDiscountPct}
                initialMax={u.maxDiscountPct}
                initialApproverId={u.discountApproverUserId}
                initialDelegatedId={u.delegatedApproverUserId}
                initialDelegationStart={u.delegationStartsAt}
                initialDelegationEnd={u.delegationEndsAt}
                approverOptions={data.discount.approverOptions}
              />
            ))}
          </tbody>
        </table>
        {data.discount.users.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">No users found.</p>
        ) : null}
      </div>

      <p className="mt-8 text-sm">
        <Link to="/" className="text-[var(--color-accent)] hover:underline">
          Back home
        </Link>
      </p>
    </div>
  )
}

function AppUserRoleRow({
  user,
}: {
  user: {
    id: string
    email: string
    epicorUserId: string | null
    epicorUserName: string | null
    authSource: 'local' | 'epicor'
    role: 'sales' | 'sales_manager' | 'admin'
  }
}) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  return (
    <tr className="border-b border-[var(--color-border)]/60">
      <td className="p-3 text-slate-200">{user.email}</td>
      <td className="p-3 text-slate-400">
        <span>{user.epicorUserId ?? '—'}</span>
        {user.epicorUserName ? (
          <span className="mt-0.5 block text-xs text-slate-500">
            {user.epicorUserName}
          </span>
        ) : null}
      </td>
      <td className="p-3 capitalize text-slate-400">{user.authSource}</td>
      <td className="p-3">
        <select
          className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-sm text-white"
          disabled={pending}
          value={user.role}
          onChange={async (e) => {
            const role = e.target.value as
              | 'sales'
              | 'sales_manager'
              | 'admin'
            setPending(true)
            try {
              await updateUserRoleFn({ data: { userId: user.id, role } })
              await router.invalidate()
            } finally {
              setPending(false)
            }
          }}
        >
          <option value="sales">Sales</option>
          <option value="sales_manager">Sales manager</option>
          <option value="admin">Admin</option>
        </select>
      </td>
    </tr>
  )
}

function AgentDiscountRulesSection({
  rules,
  salesUsers,
  router,
}: {
  rules: {
    id: string
    userId: string
    email: string
    minPct: number
    maxPct: number
    requiresApprovalAbove: number | null
  }[]
  salesUsers: { id: string; email: string }[]
  router: ReturnType<typeof useRouter>
}) {
  const [userId, setUserId] = useState('')
  const [minPct, setMinPct] = useState(0)
  const [maxPct, setMaxPct] = useState(100)
  const [approveAbove, setApproveAbove] = useState('')
  const [pending, setPending] = useState(false)

  return (
    <div className="mt-4 overflow-x-auto rounded-lg border border-[var(--color-border)]">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-[var(--color-border)] bg-[var(--color-surface-2)]">
          <tr>
            <th className="p-3 font-medium">Sales user</th>
            <th className="p-3 font-medium">Min %</th>
            <th className="p-3 font-medium">Max %</th>
            <th className="p-3 font-medium">Approval above %</th>
            <th className="p-3 font-medium" />
          </tr>
        </thead>
        <tbody>
          {rules.map((r) => (
            <tr key={r.id} className="border-b border-[var(--color-border)]/60">
              <td className="p-3 text-slate-200">{r.email}</td>
              <td className="p-3 text-slate-400">{r.minPct}</td>
              <td className="p-3 text-slate-400">{r.maxPct}</td>
              <td className="p-3 text-slate-400">
                {r.requiresApprovalAbove != null ? r.requiresApprovalAbove : '—'}
              </td>
              <td className="p-3">
                <button
                  type="button"
                  className="text-xs text-red-400 hover:underline"
                  onClick={async () => {
                    if (!confirm('Delete this agent rule?')) return
                    await deleteAgentDiscountRuleFn({ data: { id: r.id } })
                    await router.invalidate()
                  }}
                >
                  Delete
                </button>
              </td>
            </tr>
          ))}
          <tr>
            <td className="p-3">
              <select
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                className="max-w-[14rem] rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-sm text-white"
              >
                <option value="">— Select sales user —</option>
                {salesUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.email}
                  </option>
                ))}
              </select>
            </td>
            <td className="p-3">
              <input
                type="number"
                className="w-20 rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-white"
                value={minPct}
                onChange={(e) => setMinPct(Number(e.target.value))}
              />
            </td>
            <td className="p-3">
              <input
                type="number"
                className="w-20 rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-white"
                value={maxPct}
                onChange={(e) => setMaxPct(Number(e.target.value))}
              />
            </td>
            <td className="p-3">
              <input
                type="number"
                className="w-20 rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-white"
                value={approveAbove}
                onChange={(e) => setApproveAbove(e.target.value)}
                placeholder="opt"
              />
            </td>
            <td className="p-3">
              <button
                type="button"
                disabled={pending || !userId}
                onClick={async () => {
                  setPending(true)
                  try {
                    await upsertAgentDiscountRuleFn({
                      data: {
                        userId,
                        minPct,
                        maxPct,
                        requiresApprovalAbove:
                          approveAbove.trim() === ''
                            ? null
                            : Number(approveAbove),
                      },
                    })
                    setUserId('')
                    setApproveAbove('')
                    await router.invalidate()
                  } finally {
                    setPending(false)
                  }
                }}
                className="rounded-md bg-slate-600 px-2 py-1 text-xs text-white disabled:opacity-50"
              >
                Add rule
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

function UserDiscountPolicyRow({
  userId,
  email,
  initialMin,
  initialMax,
  initialApproverId,
  initialDelegatedId,
  initialDelegationStart,
  initialDelegationEnd,
  approverOptions,
}: {
  userId: string
  email: string
  initialMin: number
  initialMax: number
  initialApproverId: string | null
  initialDelegatedId: string | null
  initialDelegationStart: string | null
  initialDelegationEnd: string | null
  approverOptions: { userId: string; email: string }[]
}) {
  const router = useRouter()
  const [min, setMin] = useState(initialMin)
  const [max, setMax] = useState(initialMax)
  const [approverId, setApproverId] = useState<string>(
    initialApproverId ?? '',
  )
  const [delegatedId, setDelegatedId] = useState<string>(
    initialDelegatedId ?? '',
  )
  const [delStart, setDelStart] = useState(() =>
    isoToDatetimeLocal(initialDelegationStart),
  )
  const [delEnd, setDelEnd] = useState(() =>
    isoToDatetimeLocal(initialDelegationEnd),
  )
  const [pending, setPending] = useState(false)
  useEffect(() => {
    setMin(initialMin)
    setMax(initialMax)
    setApproverId(initialApproverId ?? '')
    setDelegatedId(initialDelegatedId ?? '')
    setDelStart(isoToDatetimeLocal(initialDelegationStart))
    setDelEnd(isoToDatetimeLocal(initialDelegationEnd))
  }, [
    initialMin,
    initialMax,
    initialApproverId,
    initialDelegatedId,
    initialDelegationStart,
    initialDelegationEnd,
  ])
  return (
    <>
      <tr className="border-b border-[var(--color-border)]/60">
        <td className="p-3 text-slate-200">{email}</td>
        <td className="p-3">
          <input
            type="number"
            min={0}
            max={100}
            step={0.5}
            value={min}
            onChange={(e) => setMin(Number(e.target.value))}
            className="w-24 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-white"
          />
        </td>
        <td className="p-3">
          <input
            type="number"
            min={0}
            max={100}
            step={0.5}
            value={max}
            onChange={(e) => setMax(Number(e.target.value))}
            className="w-24 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-white"
          />
        </td>
        <td className="p-3">
          <select
            value={approverId}
            onChange={(e) => setApproverId(e.target.value)}
            className="max-w-[14rem] rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-sm text-white"
          >
            <option value="">— None (any sales manager / admin) —</option>
            {approverOptions.map((o) => (
              <option key={o.userId} value={o.userId}>
                {o.email}
              </option>
            ))}
          </select>
        </td>
        <td className="p-3">
          <button
            type="button"
            disabled={pending}
            onClick={async () => {
              setPending(true)
              try {
                await updateUserDiscountPolicyFn({
                  data: {
                    userId,
                    maxDiscountPct: max,
                    minDiscountPct: min,
                    discountApproverUserId:
                      approverId === '' ? null : approverId,
                    delegatedApproverUserId:
                      delegatedId === '' ? null : delegatedId,
                    delegationStartsAt:
                      delegatedId !== '' && delStart
                        ? new Date(delStart).toISOString()
                        : null,
                    delegationEndsAt:
                      delegatedId !== '' && delEnd
                        ? new Date(delEnd).toISOString()
                        : null,
                  },
                })
                await router.invalidate()
              } finally {
                setPending(false)
              }
            }}
            className="rounded-md bg-slate-600 px-2 py-1 text-xs text-white hover:bg-slate-500 disabled:opacity-50"
          >
            {pending ? '…' : 'Save'}
          </button>
        </td>
      </tr>
      <tr className="border-b border-[var(--color-border)]/60 bg-slate-900/30">
        <td colSpan={5} className="px-3 pb-4 pt-0">
          <p className="text-xs text-slate-500">Approver delegation (optional)</p>
          <div className="mt-2 flex flex-wrap items-end gap-3">
            <label className="text-xs text-slate-400">
              Delegate to
              <select
                value={delegatedId}
                onChange={(e) => setDelegatedId(e.target.value)}
                className="mt-1 block max-w-[14rem] rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-sm text-white"
              >
                <option value="">— None —</option>
                {approverOptions.map((o) => (
                  <option key={o.userId} value={o.userId}>
                    {o.email}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-slate-400">
              Start
              <input
                type="datetime-local"
                value={delStart}
                onChange={(e) => setDelStart(e.target.value)}
                className="mt-1 block rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-sm text-white"
              />
            </label>
            <label className="text-xs text-slate-400">
              End
              <input
                type="datetime-local"
                value={delEnd}
                onChange={(e) => setDelEnd(e.target.value)}
                className="mt-1 block rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-sm text-white"
              />
            </label>
          </div>
        </td>
      </tr>
    </>
  )
}

function isoToDatetimeLocal(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
