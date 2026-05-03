import { useState } from 'react'
import { createFileRoute, redirect, useRouter } from '@tanstack/react-router'
import { getSessionFn } from '~/server/auth-server'
import {
  listPendingApprovalsFn,
  resolveApprovalFn,
} from '~/server/quote-server'

type PendingApprovalRow = Awaited<
  ReturnType<typeof listPendingApprovalsFn>
>[number]

export const Route = createFileRoute('/approvals')({
  beforeLoad: async () => {
    const user = await getSessionFn()
    if (!user) throw redirect({ to: '/login' })
    if (user.role !== 'sales_manager' && user.role !== 'admin') {
      throw redirect({ to: '/' })
    }
  },
  loader: async () => ({ rows: await listPendingApprovalsFn() }),
  component: ApprovalsPage,
})

function formatPendingAge(ms: number) {
  const h = ms / 3600000
  if (h < 48) return `${Math.max(1, Math.round(h))}h pending`
  const d = ms / 86400000
  return `${d.toFixed(1)}d pending`
}

function ApprovalsPage() {
  const { rows } = Route.useLoaderData()
  const router = useRouter()

  return (
    <div className="mx-auto max-w-3xl p-6">
      <h1 className="text-2xl font-semibold">Pending approvals</h1>
      <p className="mt-2 text-sm text-slate-400">
        Only <strong>sales managers</strong> and <strong>admins</strong> can approve or reject here.
        When a sales profile has a designated approver, that person is listed for visibility; any
        sales manager or admin may still take action.
      </p>
      <ul className="mt-6 space-y-3">
        {rows.map((r) => (
          <ApprovalRow key={r.id} row={r} onDone={() => void router.invalidate()} />
        ))}
      </ul>
      {rows.length === 0 ? (
        <p className="mt-6 text-slate-500">No pending requests.</p>
      ) : null}
    </div>
  )
}

function ApprovalRow({
  row,
  onDone,
}: {
  row: PendingApprovalRow
  onDone: () => void
}) {
  const snap = row.discountSnapshot as Record<string, unknown> | null
  const designated =
    typeof snap?.designatedApproverEmail === 'string'
      ? snap.designatedApproverEmail
      : null
  const effective =
    typeof snap?.effectiveApproverEmail === 'string'
      ? snap.effectiveApproverEmail
      : designated
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)

  async function decide(decision: 'approved' | 'rejected') {
    setBusy(true)
    try {
      await resolveApprovalFn({
        data: {
          approvalId: row.id,
          decision,
          reviewComment: comment.trim() || undefined,
        },
      })
      onDone()
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-2)] p-4">
      <p className="text-sm text-slate-400">Quote {row.quoteId}</p>
      <p className="mt-1 text-xs text-amber-200/90">
        {formatPendingAge(row.pendingMs)}
      </p>
      {effective ? (
        <p className="mt-1 text-sm text-slate-300">
          Effective approver:{' '}
          <span className="font-medium text-white">{effective}</span>
          {designated && designated !== effective ? (
            <span className="block text-xs text-slate-500">
              (delegated from {designated})
            </span>
          ) : null}
        </p>
      ) : (
        <p className="mt-1 text-sm text-slate-500">
          No designated approver — any sales manager or admin may review.
        </p>
      )}
      <pre className="mt-2 max-h-40 overflow-auto rounded bg-slate-950 p-2 text-xs text-slate-300">
        {JSON.stringify(row.discountSnapshot, null, 2)}
      </pre>
      <label className="mt-3 block text-sm text-slate-400">
        Comment (optional)
        <textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          rows={2}
          className="mt-1 w-full rounded-md border border-[var(--color-border)] bg-slate-950 px-2 py-1.5 text-sm text-white"
        />
      </label>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void decide('approved')}
          className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm text-white disabled:opacity-50"
        >
          Approve
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void decide('rejected')}
          className="rounded-md bg-red-700 px-3 py-1.5 text-sm text-white disabled:opacity-50"
        >
          Reject
        </button>
      </div>
    </li>
  )
}
