/** Default search when navigating to `/quotes/$quoteId` (catalog deep-link uses extra fields). */
export const emptyQuoteDetailSearch = {
  catalogPartNum: undefined as string | undefined,
  catalogDescription: undefined as string | undefined,
  catalogUnitPrice: undefined as number | undefined,
  catalogIsKit: false,
  catalogTypeCode: undefined as string | undefined,
}

/** Default search for `/quotes` list (filters + sort). */
export const emptyQuotesListSearch = {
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
