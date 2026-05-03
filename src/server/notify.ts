/**
 * Fire-and-forget notifications for approval workflow.
 * Configure APPROVAL_NOTIFY_WEBHOOK (POST JSON) and/or SMTP_* for email.
 */

function logNotify(msg: string, err?: unknown) {
  if (err) console.warn(`[notify] ${msg}`, err)
  else console.info(`[notify] ${msg}`)
}

async function postWebhook(url: string, body: Record<string, unknown>) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const t = await res.text().catch(() => '')
    throw new Error(`webhook ${res.status}: ${t.slice(0, 200)}`)
  }
}

async function sendSmtpEmail(args: {
  to: string[]
  subject: string
  text: string
}) {
  const host = process.env.SMTP_HOST
  const port = Number(process.env.SMTP_PORT ?? '587')
  const user = process.env.SMTP_USER
  const pass = process.env.SMTP_PASS
  const from = process.env.SMTP_FROM
  if (!host || !from || args.to.length === 0) return

  const nodemailerMod = await import('nodemailer')
  const nodemailer = nodemailerMod.default
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth:
      user && pass
        ? {
            user,
            pass,
          }
        : undefined,
  })
  await transporter.sendMail({
    from,
    to: args.to.join(', '),
    subject: args.subject,
    text: args.text,
  })
}

export async function notifyApprovalRequested(args: {
  quoteId: string
  approverEmails: string[]
  requesterEmail: string
  reasons: string[]
}) {
  const webhook = process.env.APPROVAL_NOTIFY_WEBHOOK?.trim()
  const payload = {
    type: 'approval_requested',
    quoteId: args.quoteId,
    approverEmails: args.approverEmails,
    requesterEmail: args.requesterEmail,
    reasons: args.reasons,
  }
  try {
    if (webhook) await postWebhook(webhook, payload)
    if (args.approverEmails.length > 0 && process.env.SMTP_HOST) {
      await sendSmtpEmail({
        to: args.approverEmails,
        subject: `Quote ${args.quoteId} pending approval`,
        text: `A quote requires your review.\n\nQuote ID: ${args.quoteId}\nRequester: ${args.requesterEmail}\n\nReasons:\n${args.reasons.join('\n')}`,
      })
    }
    if (webhook || process.env.SMTP_HOST) logNotify('approval_requested sent')
  } catch (e) {
    logNotify('approval_requested failed', e)
  }
}

export async function notifyApprovalResolved(args: {
  quoteId: string
  decision: 'approved' | 'rejected'
  reviewerEmail: string
  requesterEmail: string | null
}) {
  const webhook = process.env.APPROVAL_NOTIFY_WEBHOOK?.trim()
  const payload = {
    type: 'approval_resolved',
    quoteId: args.quoteId,
    decision: args.decision,
    reviewerEmail: args.reviewerEmail,
    requesterEmail: args.requesterEmail,
  }
  try {
    if (webhook) await postWebhook(webhook, payload)
    if (args.requesterEmail && process.env.SMTP_HOST) {
      await sendSmtpEmail({
        to: [args.requesterEmail],
        subject: `Quote ${args.quoteId} ${args.decision}`,
        text: `Your quote was ${args.decision} by ${args.reviewerEmail}.\n\nQuote ID: ${args.quoteId}`,
      })
    }
    if (webhook || (args.requesterEmail && process.env.SMTP_HOST))
      logNotify('approval_resolved sent')
  } catch (e) {
    logNotify('approval_resolved failed', e)
  }
}
