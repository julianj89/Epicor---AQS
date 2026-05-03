import type { InferSelectModel } from 'drizzle-orm'
import type { quoteLines, quotes } from '~/db/schema'

type QuoteRow = InferSelectModel<typeof quotes>
type LineRow = InferSelectModel<typeof quoteLines>

export function renderQuotePdfBuffer(args: {
  quote: QuoteRow
  lines: LineRow[]
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    void import('pdfkit')
      .then((mod) => {
        const PDFDocument = mod.default
        const doc = new PDFDocument({ margin: 48, size: 'A4' })
        const chunks: Buffer[] = []
        doc.on('data', (c: Buffer) => chunks.push(c))
        doc.on('end', () => resolve(Buffer.concat(chunks)))
        doc.on('error', reject)

        const { quote, lines } = args
        doc.fontSize(18).text('Quote', { continued: false })
        doc.moveDown(0.5)
        doc.fontSize(10).fillColor('#444')
        doc.text(`Status: ${quote.status}`)
        doc.text(
          `Customer: ${quote.customerName || quote.customerNum || '—'}`,
        )
        if (quote.customerCity)
          doc.text(`City: ${quote.customerCity}`)
        if (quote.customerTerms)
          doc.text(`Terms: ${quote.customerTerms}`)
        if (quote.epicorQuoteNum)
          doc.text(`Epicor quote #: ${quote.epicorQuoteNum}`)
        doc.moveDown()

        doc.fillColor('#000').fontSize(11)
        let y = doc.y
        const rowH = 16
        doc.fontSize(9).text('#', 48, y)
        doc.text('Part', 72, y, { width: 120 })
        doc.text('Qty', 200, y, { width: 40 })
        doc.text('Price', 240, y, { width: 60 })
        doc.text('Disc%', 300, y, { width: 40 })
        doc.text('Line €', 350, y, { width: 80 })
        y += rowH
        doc.moveTo(48, y).lineTo(520, y).stroke()
        y += 4

        for (const ln of lines) {
          const d = Math.min(100, Math.max(0, ln.discountLinePct))
          const lineNet = ln.quantity * ln.unitPrice * (1 - d / 100)
          doc.fontSize(9).text(String(ln.lineNumber), 48, y)
          doc.text(ln.partNum, 72, y, { width: 120 })
          doc.text(String(ln.quantity), 200, y, { width: 40 })
          doc.text(ln.unitPrice.toFixed(2), 240, y, { width: 60 })
          doc.text(`${d}%`, 300, y, { width: 40 })
          doc.text(lineNet.toFixed(2), 350, y, { width: 80 })
          y += rowH
          if (y > 720) {
            doc.addPage()
            y = 48
          }
        }

        doc.moveDown(2)
        doc.fontSize(10)
        doc.text(`Subtotal: ${quote.subtotal?.toFixed(2) ?? '0'}`)
        doc.text(`Quote discount: ${quote.discountQuotePct ?? 0}%`)
        doc.text(`Total: ${quote.total?.toFixed(2) ?? '0'}`)
        if (quote.notes) {
          doc.moveDown()
          doc.fontSize(9).fillColor('#333').text(`Notes:\n${quote.notes}`)
        }

        doc.end()
      })
      .catch(reject)
  })
}
