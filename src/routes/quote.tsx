import { createFileRoute, redirect } from '@tanstack/react-router'
import { emptyQuotesListSearch } from '~/lib/quote-detail-search'

export const Route = createFileRoute('/quote')({
  beforeLoad: () => {
    throw redirect({ to: '/quotes', search: { ...emptyQuotesListSearch }, replace: true })
  },
})
