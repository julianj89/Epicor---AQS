import { relations, sql } from 'drizzle-orm'
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

export const userRoleEnum = pgEnum('user_role', [
  'sales',
  'sales_manager',
  'admin',
])
export const authSourceEnum = pgEnum('auth_source', ['local', 'epicor'])
export const quoteStatusEnum = pgEnum('quote_status', [
  'draft',
  'pending_approval',
  'approved',
  'syncing',
  'rejected',
  'synced',
])
export const approvalStatusEnum = pgEnum('approval_status', [
  'pending',
  'approved',
  'rejected',
])
export const discountScopeEnum = pgEnum('discount_scope', [
  'global',
  'item',
  'agent',
])
export const syncStatusEnum = pgEnum('sync_status', [
  'pending',
  'success',
  'error',
])

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull().unique(),
    /** Bcrypt for local users; null when auth is Epicor-only. */
    passwordHash: text('password_hash'),
    epicorUserId: text('epicor_user_id'),
    epicorUserName: text('epicor_user_name'),
    authSource: authSourceEnum('auth_source').notNull().default('local'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('users_epicor_user_id_unique')
      .on(t.epicorUserId)
      .where(sql`${t.epicorUserId} is not null`),
  ],
)

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
)

export const profiles = pgTable('profiles', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  fullName: text('full_name'),
  salesRepCode: text('sales_rep_code'),
  maxDiscountPct: real('max_discount_pct').notNull().default(0),
  /** When positive, discounts below this percent (per enabled line/quote) require approval. */
  minDiscountPct: real('min_discount_pct').notNull().default(0),
  discountApproverUserId: uuid('discount_approver_user_id').references(
    () => users.id,
    { onDelete: 'set null' },
  ),
  delegatedApproverUserId: uuid('delegated_approver_user_id').references(
    () => users.id,
    { onDelete: 'set null' },
  ),
  delegationStartsAt: timestamp('delegation_starts_at', { withTimezone: true }),
  delegationEndsAt: timestamp('delegation_ends_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
})

export const userRoles = pgTable(
  'user_roles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: userRoleEnum('role').notNull(),
  },
  (t) => [uniqueIndex('user_roles_user_unique').on(t.userId)],
)

export const epicorSettings = pgTable('epicor_settings', {
  id: uuid('id').defaultRandom().primaryKey(),
  companyId: text('company_id'),
  baseUrl: text('base_url'),
  useBoForCatalog: boolean('use_bo_for_catalog').notNull().default(true),
  useBoForCustomers: boolean('use_bo_for_customers').notNull().default(true),
  baqItemsId: text('baq_items_id'),
  baqKitsId: text('baq_kits_id'),
  baqCustomersId: text('baq_customers_id'),
  baqUsersId: text('baq_users_id'),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
})

export const discountRules = pgTable('discount_rules', {
  id: uuid('id').defaultRandom().primaryKey(),
  scope: discountScopeEnum('scope').notNull(),
  partNum: text('part_num'),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  minPct: real('min_pct').notNull().default(0),
  maxPct: real('max_pct').notNull().default(100),
  requiresApprovalAbove: real('requires_approval_above'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
})

export const quotes = pgTable(
  'quotes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    customerNum: text('customer_num'),
    customerName: text('customer_name'),
    status: quoteStatusEnum('status').notNull().default('draft'),
    subtotal: real('subtotal').notNull().default(0),
    discountQuotePct: real('discount_quote_pct').notNull().default(0),
    total: real('total').notNull().default(0),
    assignedAgentId: uuid('assigned_agent_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdById: uuid('created_by_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    epicorQuoteNum: text('epicor_quote_num'),
    customerCity: text('customer_city'),
    customerTerms: text('customer_terms'),
    notes: text('notes'),
    lineDiscountsEnabled: boolean('line_discounts_enabled').notNull().default(true),
    quoteLevelDiscountEnabled: boolean('quote_level_discount_enabled')
      .notNull()
      .default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index('quotes_status_idx').on(t.status)],
)

export const quoteLines = pgTable(
  'quote_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    quoteId: uuid('quote_id')
      .notNull()
      .references(() => quotes.id, { onDelete: 'cascade' }),
    lineNumber: integer('line_number').notNull(),
    partNum: text('part_num').notNull(),
    description: text('description'),
    quantity: real('quantity').notNull().default(1),
    unitPrice: real('unit_price').notNull().default(0),
    discountLinePct: real('discount_line_pct').notNull().default(0),
    isKit: boolean('is_kit').notNull().default(false),
    /** Epicor Part.TypeCode (from catalog / PartSvc). */
    typeCode: text('type_code'),
    /** Epicor PartRev / QuoteDtl.RevisionNum when applicable. */
    revisionNum: text('revision_num'),
    /** Epicor QuoteDtl.SalesUM or SellingExpectedUM. */
    uomCode: text('uom_code'),
    /** Epicor PricePerCode (e.g. E). */
    pricePerCode: text('price_per_code'),
  },
  (t) => [index('quote_lines_quote_idx').on(t.quoteId)],
)

export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    quoteId: uuid('quote_id')
      .notNull()
      .references(() => quotes.id, { onDelete: 'cascade' }),
    requestedById: uuid('requested_by_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    discountSnapshot: jsonb('discount_snapshot').notNull(),
    status: approvalStatusEnum('status').notNull().default('pending'),
    reviewedById: uuid('reviewed_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewComment: text('review_comment'),
  },
  (t) => [index('approval_requests_status_idx').on(t.status)],
)

export const epicorSyncLog = pgTable(
  'epicor_sync_log',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    quoteId: uuid('quote_id')
      .notNull()
      .references(() => quotes.id, { onDelete: 'cascade' }),
    requestPayload: jsonb('request_payload'),
    responsePayload: jsonb('response_payload'),
    status: syncStatusEnum('status').notNull(),
    errorMessage: text('error_message'),
    epicorQuoteNum: text('epicor_quote_num'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index('epicor_sync_log_quote_idx').on(t.quoteId)],
)

export const usersRelations = relations(users, ({ many, one }) => ({
  profile: one(profiles, { fields: [users.id], references: [profiles.userId] }),
  roles: many(userRoles),
}))

export const quotesRelations = relations(quotes, ({ many, one }) => ({
  lines: many(quoteLines),
  createdBy: one(users, {
    fields: [quotes.createdById],
    references: [users.id],
  }),
}))

export const quoteLinesRelations = relations(quoteLines, ({ one }) => ({
  quote: one(quotes, { fields: [quoteLines.quoteId], references: [quotes.id] }),
}))
