// PostgreSQL queries for portfolio data (replacing Redis)

import { query, queryOne } from './db';
import { computeCurrentFY } from './fiscalYear';

// ============ Users ============

// Same statement as scripts/migrations/030_device_lock_exempt.sql, applied once
// per process so login keeps working where the migration hasn't been run.
let userSchemaReady: Promise<void> | null = null;
function ensureUserSchema(): Promise<void> {
  if (!userSchemaReady) {
    userSchemaReady = query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS device_lock_exempt BOOLEAN NOT NULL DEFAULT FALSE
    `).then(() => undefined, err => { userSchemaReady = null; throw err; });
  }
  return userSchemaReady;
}

export type UserRole = 'portfolio' | 'analyst' | 'manager';

export interface User {
  id: string;
  email: string;
  passwordHash: string;
  name: string | null;
  role: UserRole;
  isAdmin: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  deviceIdHash: string | null;
  deviceLabel: string | null;
  deviceBoundAt: string | null;
  deviceLockExempt: boolean;
}

export async function getUserByEmail(email: string): Promise<User | null> {
  await ensureUserSchema();
  const row = await queryOne<any>(`
    SELECT id, email, password_hash, name, role, is_admin, created_at, last_login_at,
           device_id_hash, device_label, device_bound_at, device_lock_exempt
    FROM users WHERE email = $1
  `, [email]);

  if (!row) return null;

  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    name: row.name,
    role: row.role || 'analyst',
    isAdmin: !!row.is_admin,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    deviceIdHash: row.device_id_hash ?? null,
    deviceLabel: row.device_label ?? null,
    deviceBoundAt: row.device_bound_at ?? null,
    deviceLockExempt: !!row.device_lock_exempt,
  };
}

// Bind an account to a device: store the token hash and a human-readable label.
export async function bindUserDevice(email: string, deviceIdHash: string, deviceLabel: string | null): Promise<void> {
  await query(`
    UPDATE users
    SET device_id_hash = $1, device_label = $2, device_bound_at = NOW()
    WHERE email = $3
  `, [deviceIdHash, deviceLabel, email]);
}

// Clear an account's device lock so it can re-bind on next login (admin action).
export async function clearUserDevice(email: string): Promise<void> {
  await query(`
    UPDATE users
    SET device_id_hash = NULL, device_label = NULL, device_bound_at = NULL
    WHERE email = $1
  `, [email]);
}

// Exempt an account from (or return it to) device locking. Either way the old
// binding is cleared, so re-enabling the lock binds the next device used.
export async function setUserDeviceLockExempt(email: string, exempt: boolean): Promise<void> {
  await ensureUserSchema();
  await query(`
    UPDATE users
    SET device_lock_exempt = $1, device_id_hash = NULL, device_label = NULL, device_bound_at = NULL
    WHERE email = $2
  `, [exempt, email]);
}

export async function createUser(email: string, passwordHash: string, name?: string, role: UserRole = 'analyst', isAdmin = false): Promise<User> {
  const rows = await query<any>(`
    INSERT INTO users (email, password_hash, name, role, is_admin)
    VALUES ($1, $2, $3, $4, $5)
    RETURNING id, email, password_hash, name, role, is_admin, created_at, last_login_at,
              device_id_hash, device_label, device_bound_at
  `, [email, passwordHash, name || null, role, isAdmin]);

  const row = rows[0];
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    name: row.name,
    role: row.role || 'analyst',
    isAdmin: !!row.is_admin,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    deviceIdHash: row.device_id_hash ?? null,
    deviceLabel: row.device_label ?? null,
    deviceBoundAt: row.device_bound_at ?? null,
    deviceLockExempt: false,
  };
}

export async function updateUserLastLogin(email: string): Promise<void> {
  await query(`
    UPDATE users SET last_login_at = NOW() WHERE email = $1
  `, [email]);
}

export async function updateUserPassword(email: string, passwordHash: string): Promise<void> {
  await query(`
    UPDATE users SET password_hash = $1 WHERE email = $2
  `, [passwordHash, email]);
}

// ============ Admin Functions ============

export interface UserSummary {
  id: string;
  email: string;
  name: string | null;
  role: UserRole;
  isAdmin: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  deviceBound: boolean;
  deviceLabel: string | null;
  deviceBoundAt: string | null;
  deviceLockExempt: boolean;
}

export async function getAllUsers(): Promise<UserSummary[]> {
  await ensureUserSchema();
  const rows = await query<any>(`
    SELECT id, email, name, role, is_admin, created_at, last_login_at,
           device_id_hash, device_label, device_bound_at, device_lock_exempt
    FROM users
    ORDER BY created_at DESC
  `);

  return rows.map(row => ({
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role || 'analyst',
    isAdmin: !!row.is_admin,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    deviceBound: !!row.device_id_hash,
    deviceLabel: row.device_label ?? null,
    deviceBoundAt: row.device_bound_at ?? null,
    deviceLockExempt: !!row.device_lock_exempt,
  }));
}

export async function updateUserRole(email: string, role: UserRole): Promise<void> {
  await query(`
    UPDATE users SET role = $1 WHERE email = $2
  `, [role, email]);
}

export async function setUserAdmin(email: string, isAdmin: boolean): Promise<void> {
  await query(`UPDATE users SET is_admin = $1 WHERE email = $2`, [isAdmin, email]);
}

export async function hasAnyAdmin(): Promise<boolean> {
  const row = await queryOne<any>(`SELECT 1 FROM users WHERE is_admin LIMIT 1`);
  return !!row;
}

export async function deleteUser(email: string): Promise<void> {
  await query(`DELETE FROM users WHERE email = $1`, [email]);
}

// ============ Allowed Emails ============

export interface AllowedEmail {
  id: string;
  email: string;
  role: UserRole;
  addedBy: string | null;
  createdAt: string;
}

const USER_ROLES: UserRole[] = ['portfolio', 'analyst', 'manager'];
export const isUserRole = (r: unknown): r is UserRole => USER_ROLES.includes(r as UserRole);

// The role a person gets when they register (migration 032; added here too so
// older databases pick it up without a manual step).
let allowlistRoleReady = false;
async function ensureAllowlistRole(): Promise<void> {
  if (allowlistRoleReady) return;
  await query(`ALTER TABLE allowed_emails ADD COLUMN IF NOT EXISTS role VARCHAR(50) NOT NULL DEFAULT 'analyst'`);
  allowlistRoleReady = true;
}

function toAllowedEmail(row: any): AllowedEmail {
  return {
    id: row.id,
    email: row.email,
    role: isUserRole(row.role) ? row.role : 'analyst',
    addedBy: row.added_by,
    createdAt: row.created_at,
  };
}

/** The role set for this email in the allowlist, or null when it isn't allowed. */
export async function getAllowlistRole(email: string): Promise<UserRole | null> {
  await ensureAllowlistRole();
  const row = await queryOne<any>(`
    SELECT role FROM allowed_emails WHERE email = $1
  `, [email.toLowerCase().trim()]);
  if (!row) return null;
  return isUserRole(row.role) ? row.role : 'analyst';
}

export async function getAllowedEmails(): Promise<AllowedEmail[]> {
  await ensureAllowlistRole();
  const rows = await query<any>(`
    SELECT id, email, role, added_by, created_at
    FROM allowed_emails
    ORDER BY created_at DESC
  `);
  return rows.map(toAllowedEmail);
}

export async function addAllowedEmail(email: string, addedBy: string, role: UserRole = 'analyst'): Promise<AllowedEmail> {
  await ensureAllowlistRole();
  const rows = await query<any>(`
    INSERT INTO allowed_emails (email, added_by, role)
    VALUES ($1, $2, $3)
    ON CONFLICT (email) DO NOTHING
    RETURNING id, email, role, added_by, created_at
  `, [email.toLowerCase().trim(), addedBy, role]);

  if (rows.length === 0) {
    throw new Error('Email already in allowlist');
  }
  return toAllowedEmail(rows[0]);
}

export async function setAllowedEmailRole(email: string, role: UserRole): Promise<boolean> {
  await ensureAllowlistRole();
  const rows = await query(`
    UPDATE allowed_emails SET role = $2 WHERE email = $1 RETURNING id
  `, [email.toLowerCase().trim(), role]);
  return rows.length > 0;
}

export async function removeAllowedEmail(email: string): Promise<boolean> {
  const rows = await query(`
    DELETE FROM allowed_emails WHERE email = $1 RETURNING id
  `, [email.toLowerCase().trim()]);
  return rows.length > 0;
}

// ============ Sessions ============

export interface Session {
  id: string;
  sessionId: string;
  userEmail: string;
  createdAt: string;
  expiresAt: string;
}

export async function createSession(sessionId: string, userEmail: string, expiresAt: Date): Promise<Session> {
  const rows = await query<any>(`
    INSERT INTO sessions (session_id, user_email, expires_at)
    VALUES ($1, $2, $3)
    RETURNING id, session_id, user_email, created_at, expires_at
  `, [sessionId, userEmail, expiresAt.toISOString()]);

  const row = rows[0];
  return {
    id: row.id,
    sessionId: row.session_id,
    userEmail: row.user_email,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

export async function getSession(sessionId: string): Promise<Session | null> {
  const row = await queryOne<any>(`
    SELECT id, session_id, user_email, created_at, expires_at
    FROM sessions
    WHERE session_id = $1 AND expires_at > NOW()
  `, [sessionId]);

  if (!row) return null;

  return {
    id: row.id,
    sessionId: row.session_id,
    userEmail: row.user_email,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

// Session plus the owning user's name and role in one round trip, so auth
// doesn't need a second query (and handlers don't need a getUserByEmail).
export async function getSessionWithUser(sessionId: string): Promise<{ userEmail: string; name: string | null; role: UserRole; isAdmin: boolean } | null> {
  const row = await queryOne<any>(`
    SELECT s.user_email, u.name, u.role, u.is_admin
    FROM sessions s
    JOIN users u ON u.email = s.user_email
    WHERE s.session_id = $1 AND s.expires_at > NOW()
  `, [sessionId]);
  if (!row) return null;
  return { userEmail: row.user_email, name: row.name ?? null, role: row.role || 'analyst', isAdmin: !!row.is_admin };
}

export async function extendSession(sessionId: string, expiresAt: Date): Promise<void> {
  await query(`UPDATE sessions SET expires_at = $2 WHERE session_id = $1`, [sessionId, expiresAt.toISOString()]);
}

export async function deleteSession(sessionId: string): Promise<void> {
  await query(`DELETE FROM sessions WHERE session_id = $1`, [sessionId]);
}

export async function deleteUserSessions(userEmail: string): Promise<void> {
  await query(`DELETE FROM sessions WHERE user_email = $1`, [userEmail]);
}

// ============ Portfolio Data ============

export async function getPortfolioData(): Promise<any[] | null> {
  const row = await queryOne<any>(`
    SELECT data FROM portfolio_data ORDER BY updated_at DESC LIMIT 1
  `);
  return row?.data || null;
}

export async function savePortfolioData(data: any[]): Promise<void> {
  await query(`
    INSERT INTO portfolio_data (id, data)
    VALUES (gen_random_uuid(), $1)
    ON CONFLICT (id) DO UPDATE SET data = $1, updated_at = NOW()
  `, [JSON.stringify(data)]);

  // Keep only the latest record
  await query(`
    DELETE FROM portfolio_data
    WHERE id NOT IN (SELECT id FROM portfolio_data ORDER BY updated_at DESC LIMIT 1)
  `);
}

// ============ GridKey Data ============

// ~3 months of daily uploads
const GRIDKEY_SNAPSHOTS_KEPT = 60;

export async function getGridKeyData(): Promise<any[] | null> {
  const row = await queryOne<any>(`
    SELECT data FROM gridkey_data ORDER BY updated_at DESC LIMIT 1
  `);
  return row?.data || null;
}

export async function saveGridKeyData(data: any[]): Promise<void> {
  await query(`
    INSERT INTO gridkey_data (id, data)
    VALUES (gen_random_uuid(), $1)
    ON CONFLICT (id) DO UPDATE SET data = $1, updated_at = NOW()
  `, [JSON.stringify(data)]);

  // Keep recent snapshots (not just the latest) so holdings can be diffed
  // between uploads when quantities change unexpectedly. Readers always take
  // the newest row.
  await query(`
    DELETE FROM gridkey_data
    WHERE id NOT IN (SELECT id FROM gridkey_data ORDER BY updated_at DESC LIMIT ${GRIDKEY_SNAPSHOTS_KEPT})
  `);
}

// ============ Private Investments ============

export async function getPrivateInvestments(): Promise<{ totalInvested: number; count: number }> {
  const row = await queryOne<any>(`
    SELECT total_invested, count FROM private_investments LIMIT 1
  `);
  return {
    totalInvested: row?.total_invested ? Number(row.total_invested) : 0,
    count: row?.count || 0,
  };
}

export async function savePrivateInvestments(totalInvested: number, count: number): Promise<void> {
  const existing = await queryOne(`SELECT id FROM private_investments LIMIT 1`);

  if (existing) {
    await query(`
      UPDATE private_investments
      SET total_invested = $1, count = $2, updated_at = NOW()
    `, [totalInvested, count]);
  } else {
    await query(`
      INSERT INTO private_investments (total_invested, count)
      VALUES ($1, $2)
    `, [totalInvested, count]);
  }
}

// ============ Portfolio History ============

export async function getPortfolioHistory(): Promise<{ date: string; value: number; timestamp: number }[]> {
  const rows = await query<any>(`
    SELECT date, value, EXTRACT(EPOCH FROM recorded_at) * 1000 as timestamp
    FROM portfolio_history
    ORDER BY date ASC
  `);

  return rows.map(row => ({
    date: row.date.toISOString().split('T')[0],
    value: Number(row.value),
    timestamp: Number(row.timestamp),
  }));
}

export async function savePortfolioHistoryEntry(date: string, value: number): Promise<void> {
  await query(`
    INSERT INTO portfolio_history (date, value)
    VALUES ($1, $2)
    ON CONFLICT (date) DO UPDATE SET value = $2, recorded_at = NOW()
  `, [date, value]);
}

// ============ Factsheet Inputs ============

import type { FactsheetInputs } from '../types/factsheet';

export async function getFactsheetInputs(month: string): Promise<FactsheetInputs | null> {
  const row = await queryOne<any>(`
    SELECT month, cash_position, pm_note, fno_positions,
           EXTRACT(EPOCH FROM updated_at) * 1000 AS updated_ms
    FROM factsheet_inputs WHERE month = $1
  `, [month]);
  if (!row) return null;
  return {
    month: row.month,
    cashPosition: row.cash_position != null ? Number(row.cash_position) : null,
    pmNote: row.pm_note ?? null,
    fnoPositions: Array.isArray(row.fno_positions) ? row.fno_positions : [],
    updatedAt: row.updated_ms ? new Date(Number(row.updated_ms)).toISOString() : undefined,
  };
}

export async function upsertFactsheetInputs(data: FactsheetInputs): Promise<void> {
  await query(`
    INSERT INTO factsheet_inputs (month, cash_position, pm_note, fno_positions, updated_at)
    VALUES ($1, $2, $3, $4::jsonb, NOW())
    ON CONFLICT (month) DO UPDATE SET
      cash_position = $2,
      pm_note = $3,
      fno_positions = $4::jsonb,
      updated_at = NOW()
  `, [
    data.month,
    data.cashPosition ?? null,
    data.pmNote ?? null,
    JSON.stringify(data.fnoPositions ?? []),
  ]);
}

// ============ Portfolio Metrics History ============

export interface PortfolioMetricsEntry {
  avgPE: number | null;
  avgProfitGrowth: number | null;
  avgSalesGrowth: number | null;
  avgMarketCap: number | null;
  avgRSI: number | null;
  avgROCE: number | null;
  avgDMA50: number | null;
  avgDMA200: number | null;
  avgDownFrom52WH: number | null;
  avgUpFrom52WL: number | null;
  weightedAllTimeGain: number | null;
  weighted1YReturn: number | null;
  top5Concentration: number | null;
}

export async function getPortfolioMetricsHistory(): Promise<({ date: string } & PortfolioMetricsEntry)[]> {
  const rows = await query<any>(`
    SELECT date, avg_pe, avg_profit_growth, avg_sales_growth, avg_market_cap,
           avg_rsi, avg_roce, avg_dma50, avg_dma200, avg_down_from_52w_high,
           avg_up_from_52w_low, weighted_all_time_gain, weighted_1y_return,
           top5_concentration
    FROM portfolio_metrics_history
    ORDER BY date ASC
  `);

  const num = (v: any): number | null => (v === null || v === undefined ? null : Number(v));

  return rows.map(row => ({
    date: row.date.toISOString().split('T')[0],
    avgPE: num(row.avg_pe),
    avgProfitGrowth: num(row.avg_profit_growth),
    avgSalesGrowth: num(row.avg_sales_growth),
    avgMarketCap: num(row.avg_market_cap),
    avgRSI: num(row.avg_rsi),
    avgROCE: num(row.avg_roce),
    avgDMA50: num(row.avg_dma50),
    avgDMA200: num(row.avg_dma200),
    avgDownFrom52WH: num(row.avg_down_from_52w_high),
    avgUpFrom52WL: num(row.avg_up_from_52w_low),
    weightedAllTimeGain: num(row.weighted_all_time_gain),
    weighted1YReturn: num(row.weighted_1y_return),
    top5Concentration: num(row.top5_concentration),
  }));
}

export async function savePortfolioMetricsEntry(date: string, m: PortfolioMetricsEntry): Promise<void> {
  await query(`
    INSERT INTO portfolio_metrics_history (
      date, avg_pe, avg_profit_growth, avg_sales_growth, avg_market_cap,
      avg_rsi, avg_roce, avg_dma50, avg_dma200, avg_down_from_52w_high,
      avg_up_from_52w_low, weighted_all_time_gain, weighted_1y_return, top5_concentration
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
    ON CONFLICT (date) DO UPDATE SET
      avg_pe = $2, avg_profit_growth = $3, avg_sales_growth = $4, avg_market_cap = $5,
      avg_rsi = $6, avg_roce = $7, avg_dma50 = $8, avg_dma200 = $9,
      avg_down_from_52w_high = $10, avg_up_from_52w_low = $11,
      weighted_all_time_gain = $12, weighted_1y_return = $13, top5_concentration = $14,
      recorded_at = NOW()
  `, [
    date, m.avgPE, m.avgProfitGrowth, m.avgSalesGrowth, m.avgMarketCap,
    m.avgRSI, m.avgROCE, m.avgDMA50, m.avgDMA200, m.avgDownFrom52WH,
    m.avgUpFrom52WL, m.weightedAllTimeGain, m.weighted1YReturn, m.top5Concentration,
  ]);
}

// ============ Stock Remarks ============

export async function getAllRemarks(): Promise<Record<string, string>> {
  const rows = await query<any>(`SELECT stock_code, remarks FROM stock_remarks WHERE remarks IS NOT NULL`);
  const result: Record<string, string> = {};
  rows.forEach(row => { result[row.stock_code] = row.remarks; });
  return result;
}

export async function setRemark(stockCode: string, remarks: string | null): Promise<void> {
  if (remarks) {
    await query(`
      INSERT INTO stock_remarks (stock_code, remarks)
      VALUES ($1, $2)
      ON CONFLICT (stock_code) DO UPDATE SET remarks = $2, updated_at = NOW()
    `, [stockCode, remarks]);
  } else {
    await query(`DELETE FROM stock_remarks WHERE stock_code = $1`, [stockCode]);
  }
}

// ============ Bulk-deal People Lists (global, shared) ============

let bulkDealPeopleTableReady = false;
async function ensureBulkDealPeopleTable(): Promise<void> {
  if (bulkDealPeopleTableReady) return;
  await query(`
    CREATE TABLE IF NOT EXISTS bulk_deal_people (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      list_type   VARCHAR(10) NOT NULL CHECK (list_type IN ('include', 'exclude')),
      client_name VARCHAR(255) NOT NULL,
      created_at  TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      UNIQUE (list_type, client_name)
    )
  `);
  bulkDealPeopleTableReady = true;
}

export async function getBulkDealPeople(): Promise<{ include: string[]; exclude: string[] }> {
  await ensureBulkDealPeopleTable();
  const rows = await query<any>(`SELECT list_type, client_name FROM bulk_deal_people ORDER BY client_name ASC`);
  const result = { include: [] as string[], exclude: [] as string[] };
  rows.forEach(r => {
    if (r.list_type === 'include' || r.list_type === 'exclude') result[r.list_type as 'include' | 'exclude'].push(r.client_name);
  });
  return result;
}

export async function addBulkDealPerson(listType: 'include' | 'exclude', clientName: string): Promise<void> {
  await ensureBulkDealPeopleTable();
  await query(`
    INSERT INTO bulk_deal_people (list_type, client_name)
    VALUES ($1, $2)
    ON CONFLICT (list_type, client_name) DO NOTHING
  `, [listType, clientName]);
}

export async function removeBulkDealPerson(listType: 'include' | 'exclude', clientName: string): Promise<void> {
  await ensureBulkDealPeopleTable();
  await query(`DELETE FROM bulk_deal_people WHERE list_type = $1 AND client_name = $2`, [listType, clientName]);
}

// ============ FY-Start (1 April) Reference Prices ============
// Ticker → price on the first day of the financial year. Used as an EXACT
// baseline for FY-to-date returns instead of approximating with screener window
// returns. Keyed by ticker (NSE or BSE); whatever is uploaded is stored, even
// tickers that aren't currently in the portfolio.

let fyStartPricesTableReady = false;
async function ensureFYStartPricesTable(): Promise<void> {
  if (fyStartPricesTableReady) return;
  await query(`
    CREATE TABLE IF NOT EXISTS fy_start_prices (
      ticker     VARCHAR(30) PRIMARY KEY,
      price      DECIMAL(14,4) NOT NULL,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    )
  `);
  fyStartPricesTableReady = true;
}

export async function getFYStartPrices(): Promise<Record<string, number>> {
  await ensureFYStartPricesTable();
  const rows = await query<any>(`SELECT ticker, price FROM fy_start_prices`);
  const result: Record<string, number> = {};
  rows.forEach(r => { result[String(r.ticker).toUpperCase()] = Number(r.price); });
  return result;
}

export async function saveFYStartPrices(entries: { ticker: string; price: number }[]): Promise<number> {
  await ensureFYStartPricesTable();
  const valid = entries.filter(e => e.ticker && typeof e.price === 'number' && !isNaN(e.price));
  if (valid.length === 0) return 0;
  const CHUNK = 500;
  for (let i = 0; i < valid.length; i += CHUNK) {
    const chunk = valid.slice(i, i + CHUNK);
    const values: any[] = [];
    const placeholders = chunk.map((e, idx) => {
      values.push(e.ticker.toUpperCase(), e.price);
      return `($${idx * 2 + 1}, $${idx * 2 + 2}, NOW())`;
    }).join(',');
    await query(`
      INSERT INTO fy_start_prices (ticker, price, updated_at)
      VALUES ${placeholders}
      ON CONFLICT (ticker) DO UPDATE SET price = EXCLUDED.price, updated_at = NOW()
    `, values);
  }
  return valid.length;
}

// ============ App Settings (key/value) ============

let appSettingsTableReady = false;
async function ensureAppSettingsTable(): Promise<void> {
  if (appSettingsTableReady) return;
  await query(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key        VARCHAR(64) PRIMARY KEY,
      value      TEXT NOT NULL,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    )
  `);
  appSettingsTableReady = true;
}

export async function getSetting(key: string): Promise<string | null> {
  await ensureAppSettingsTable();
  const row = await queryOne<{ value: string }>(
    `SELECT value FROM app_settings WHERE key = $1`,
    [key],
  );
  return row?.value ?? null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  await ensureAppSettingsTable();
  await query(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, value],
  );
}

const CURRENT_FY_KEY = 'current_fiscal_year';

// The admin-controlled current fiscal year (ending year, e.g. 2027). Falls back
// to the date-derived FY the first time before an admin has set it explicitly.
export async function getCurrentFiscalYear(): Promise<number> {
  const raw = await getSetting(CURRENT_FY_KEY);
  const parsed = raw != null ? parseInt(raw, 10) : NaN;
  return Number.isFinite(parsed) ? parsed : computeCurrentFY();
}

export async function setCurrentFiscalYear(fy: number): Promise<number> {
  if (!Number.isFinite(fy)) throw new Error('Invalid fiscal year');
  await setSetting(CURRENT_FY_KEY, String(Math.trunc(fy)));
  return Math.trunc(fy);
}

// ============ Realized Exits ============
// When a holding is fully sold (detected on GridKey upload — it vanishes from the
// snapshot) we snapshot the realized P&L inputs here so exits still contribute to
// period returns. Exit price is the last-known market price at detection time.

export interface RealizedExit {
  id: string;
  ticker: string;
  companyName: string;
  quantity: number | null;
  avgBuyPrice: number | null;
  exitPrice: number | null;
  exitDate: string | null;
  entryDate: string | null;
  entryPrice: number | null;
  fyStartPrice: number | null;
  createdAt: string;
}

let realizedExitsTableReady = false;
async function ensureRealizedExitsTable(): Promise<void> {
  if (realizedExitsTableReady) return;
  await query(`
    CREATE TABLE IF NOT EXISTS realized_exits (
      id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      ticker         VARCHAR(30) NOT NULL,
      company_name   VARCHAR(255),
      quantity       DECIMAL(18,4),
      avg_buy_price  DECIMAL(14,4),
      exit_price     DECIMAL(14,4),
      exit_date      DATE NOT NULL DEFAULT CURRENT_DATE,
      entry_date     DATE,
      entry_price    DECIMAL(14,4),
      fy_start_price DECIMAL(14,4),
      created_at     TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    )
  `);
  realizedExitsTableReady = true;
}

export async function recordRealizedExit(e: {
  ticker: string;
  companyName: string;
  quantity: number | null;
  avgBuyPrice: number | null;
  exitPrice: number | null;
  exitDate: string;
  entryDate: string | null;
  entryPrice: number | null;
  fyStartPrice: number | null;
}): Promise<void> {
  await ensureRealizedExitsTable();
  await query(`
    INSERT INTO realized_exits
      (ticker, company_name, quantity, avg_buy_price, exit_price, exit_date, entry_date, entry_price, fy_start_price)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
  `, [
    e.ticker.toUpperCase(), e.companyName, e.quantity, e.avgBuyPrice, e.exitPrice,
    e.exitDate, e.entryDate, e.entryPrice, e.fyStartPrice,
  ]);
}

export async function getRealizedExits(): Promise<RealizedExit[]> {
  await ensureRealizedExitsTable();
  const rows = await query<any>(`
    SELECT id, ticker, company_name,
           quantity, avg_buy_price, exit_price,
           TO_CHAR(exit_date, 'YYYY-MM-DD')  AS exit_date,
           TO_CHAR(entry_date, 'YYYY-MM-DD') AS entry_date,
           entry_price, fy_start_price, created_at
    FROM realized_exits
    ORDER BY exit_date DESC
  `);
  return rows.map(r => ({
    id: r.id,
    ticker: r.ticker,
    companyName: r.company_name,
    quantity: r.quantity != null ? Number(r.quantity) : null,
    avgBuyPrice: r.avg_buy_price != null ? Number(r.avg_buy_price) : null,
    exitPrice: r.exit_price != null ? Number(r.exit_price) : null,
    exitDate: r.exit_date,
    entryDate: r.entry_date,
    entryPrice: r.entry_price != null ? Number(r.entry_price) : null,
    fyStartPrice: r.fy_start_price != null ? Number(r.fy_start_price) : null,
    createdAt: r.created_at,
  }));
}

// ============ Stock Assignments ============

export async function getAllAssignments(): Promise<Record<string, string>> {
  const rows = await query<any>(`SELECT stock_code, assigned_to FROM stock_assignments WHERE assigned_to IS NOT NULL`);
  const result: Record<string, string> = {};
  rows.forEach(row => { result[row.stock_code] = row.assigned_to; });
  return result;
}

export async function setAssignment(stockCode: string, assignedTo: string | null): Promise<void> {
  if (assignedTo) {
    await query(`
      INSERT INTO stock_assignments (stock_code, assigned_to)
      VALUES ($1, $2)
      ON CONFLICT (stock_code) DO UPDATE SET assigned_to = $2, updated_at = NOW()
    `, [stockCode, assignedTo]);
  } else {
    await query(`DELETE FROM stock_assignments WHERE stock_code = $1`, [stockCode]);
  }
}

// ============ Stock Buckets ============

export async function getAllBuckets(): Promise<Record<string, string>> {
  const rows = await query<any>(`SELECT stock_code, bucket FROM stock_buckets WHERE bucket IS NOT NULL`);
  const result: Record<string, string> = {};
  rows.forEach(row => { result[row.stock_code] = row.bucket; });
  return result;
}

export async function setBucket(stockCode: string, bucket: string | null): Promise<void> {
  if (bucket) {
    await query(`
      INSERT INTO stock_buckets (stock_code, bucket)
      VALUES ($1, $2)
      ON CONFLICT (stock_code) DO UPDATE SET bucket = $2, updated_at = NOW()
    `, [stockCode, bucket]);
  } else {
    await query(`DELETE FROM stock_buckets WHERE stock_code = $1`, [stockCode]);
  }
}

// ============ Stock Positioning ============

export interface StockPositioning {
  conviction: string;
  strategyType: string;
  actionIntent: string;
  timeHorizon?: string;
}

export async function getAllPositioning(): Promise<Record<string, StockPositioning>> {
  const rows = await query<any>(`
    SELECT stock_code, conviction, strategy_type, action_intent, time_horizon
    FROM stock_positioning
  `);

  const result: Record<string, StockPositioning> = {};
  rows.forEach(row => {
    result[row.stock_code] = {
      conviction: row.conviction,
      strategyType: row.strategy_type,
      actionIntent: row.action_intent,
      timeHorizon: row.time_horizon || undefined,
    };
  });
  return result;
}

export async function setPositioning(stockCode: string, positioning: StockPositioning): Promise<void> {
  await query(`
    INSERT INTO stock_positioning (stock_code, conviction, strategy_type, action_intent, time_horizon)
    VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (stock_code) DO UPDATE SET
      conviction = $2,
      strategy_type = $3,
      action_intent = $4,
      time_horizon = $5,
      updated_at = NOW()
  `, [stockCode, positioning.conviction, positioning.strategyType, positioning.actionIntent, positioning.timeHorizon || null]);
}

// Set the action (add / hold / trim / exit) for many stocks at once. Stocks with
// no positioning row yet get one with the default conviction and strategy.
export async function setActionIntentBulk(stockCodes: string[], actionIntent: string, defaultStrategy: string): Promise<void> {
  await query(`
    INSERT INTO stock_positioning (stock_code, conviction, strategy_type, action_intent)
    SELECT code, 'medium', $3, $2 FROM UNNEST($1::text[]) AS code
    ON CONFLICT (stock_code) DO UPDATE SET
      action_intent = $2,
      updated_at = NOW()
  `, [stockCodes, actionIntent, defaultStrategy]);
}

export async function deletePositioning(stockCode: string): Promise<void> {
  await query(`DELETE FROM stock_positioning WHERE stock_code = $1`, [stockCode]);
}

// ============ Stock Themes ============

export async function getAllThemes(): Promise<Record<string, string[]>> {
  const rows = await query<any>(`SELECT stock_code, themes FROM stock_themes WHERE array_length(themes, 1) > 0`);
  const result: Record<string, string[]> = {};
  rows.forEach(row => { result[row.stock_code] = row.themes; });
  return result;
}

export async function setThemes(stockCode: string, themes: string[]): Promise<void> {
  if (themes.length > 0) {
    await query(`
      INSERT INTO stock_themes (stock_code, themes)
      VALUES ($1, $2)
      ON CONFLICT (stock_code) DO UPDATE SET themes = $2, updated_at = NOW()
    `, [stockCode, themes]);
  } else {
    await query(`DELETE FROM stock_themes WHERE stock_code = $1`, [stockCode]);
  }
}

export async function getAllThemeNames(): Promise<string[]> {
  const rows = await query<any>(`SELECT DISTINCT UNNEST(themes) AS theme FROM stock_themes ORDER BY 1`);
  return rows.map((row: any) => row.theme);
}

// ============ Stock Entry Data ============

export interface StockEntryData {
  entryDate: string | null;
  entryPrice: number | null;
}

// Format a pg DATE value to YYYY-MM-DD without a timezone shift. node-pg parses
// a DATE column into a JS Date at local midnight, so toISOString() (UTC) can roll
// the calendar day back one on servers behind UTC; read the local components instead.
function formatDateOnly(d: Date | string | null): string | null {
  if (!d) return null;
  if (typeof d === 'string') return d.split('T')[0];
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function getAllEntryData(): Promise<Record<string, StockEntryData>> {
  const rows = await query<any>(`SELECT stock_code, entry_date, entry_price FROM stock_entry_data`);

  const result: Record<string, StockEntryData> = {};
  rows.forEach(row => {
    result[row.stock_code] = {
      entryDate: formatDateOnly(row.entry_date),
      entryPrice: row.entry_price != null ? Number(row.entry_price) : null,
    };
  });
  return result;
}

export async function setEntryData(stockCode: string, entryDate: string | null, entryPrice: number | null): Promise<void> {
  await query(`
    INSERT INTO stock_entry_data (stock_code, entry_date, entry_price)
    VALUES ($1, $2, $3)
    ON CONFLICT (stock_code) DO UPDATE SET
      entry_date = $2,
      entry_price = $3,
      updated_at = NOW()
  `, [stockCode, entryDate, entryPrice]);
}

export async function bulkSetEntryData(entries: { stockCode: string; entryDate: string | null; entryPrice: number | null }[]): Promise<void> {
  for (const entry of entries) {
    await setEntryData(entry.stockCode, entry.entryDate, entry.entryPrice);
  }
}

// ============ Stock Pledges ============
//
// We pledge listed holdings for LAS (Loan Against Securities) and F&O margin.
// Tracks the pledged quantity and where it is pledged for each stock code.

export type PledgeWhere = 'LAS' | 'F&O';

export interface StockPledge {
  pledgedQty: number | null;
  pledgedWhere: PledgeWhere | null;
}

let pledgesTableReady = false;
async function ensurePledgesTable(): Promise<void> {
  if (pledgesTableReady) return;
  await query(`
    CREATE TABLE IF NOT EXISTS stock_pledges (
      stock_code    VARCHAR(50) PRIMARY KEY,
      pledged_qty   NUMERIC,
      pledged_where VARCHAR(10) CHECK (pledged_where IN ('LAS', 'F&O')),
      updated_at    TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    )
  `);
  pledgesTableReady = true;
}

export async function getAllPledges(): Promise<Record<string, StockPledge>> {
  await ensurePledgesTable();
  const rows = await query<any>(`SELECT stock_code, pledged_qty, pledged_where FROM stock_pledges`);
  const result: Record<string, StockPledge> = {};
  rows.forEach(row => {
    result[row.stock_code] = {
      pledgedQty: row.pledged_qty != null ? Number(row.pledged_qty) : null,
      pledgedWhere: row.pledged_where || null,
    };
  });
  return result;
}

export async function setPledge(
  stockCode: string,
  pledgedQty: number | null,
  pledgedWhere: PledgeWhere | null
): Promise<void> {
  await ensurePledgesTable();
  // Remove the record entirely when there is nothing pledged.
  if ((pledgedQty == null || pledgedQty === 0) && !pledgedWhere) {
    await query(`DELETE FROM stock_pledges WHERE stock_code = $1`, [stockCode]);
    return;
  }
  await query(`
    INSERT INTO stock_pledges (stock_code, pledged_qty, pledged_where)
    VALUES ($1, $2, $3)
    ON CONFLICT (stock_code) DO UPDATE SET
      pledged_qty = $2,
      pledged_where = $3,
      updated_at = NOW()
  `, [stockCode, pledgedQty, pledgedWhere]);
}

// ============ MTF (Margin Trading Facility) ============
//
// Marks holdings bought with MTF funding. A row exists only for stocks marked
// "with MTF"; no row means without MTF.

let mtfTableReady = false;
async function ensureMtfTable(): Promise<void> {
  if (mtfTableReady) return;
  await query(`
    CREATE TABLE IF NOT EXISTS stock_mtf (
      stock_code VARCHAR(50) PRIMARY KEY,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    )
  `);
  mtfTableReady = true;
}

export async function getAllMtf(): Promise<Record<string, boolean>> {
  await ensureMtfTable();
  const rows = await query<any>(`SELECT stock_code FROM stock_mtf`);
  const result: Record<string, boolean> = {};
  rows.forEach(row => { result[row.stock_code] = true; });
  return result;
}

export async function setMtf(stockCode: string, mtf: boolean): Promise<void> {
  await ensureMtfTable();
  if (!mtf) {
    await query(`DELETE FROM stock_mtf WHERE stock_code = $1`, [stockCode]);
    return;
  }
  await query(`
    INSERT INTO stock_mtf (stock_code) VALUES ($1)
    ON CONFLICT (stock_code) DO UPDATE SET updated_at = NOW()
  `, [stockCode]);
}

// ============ Technical States ============

export interface TechnicalState {
  stockCode: string;
  stockName: string;
  above50DMA: boolean;
  above200DMA: boolean;
  dma50Above200: boolean;
  near52WeekHigh: boolean;
  near52WeekLow: boolean;
  profitGrowthAbove15: boolean;
  salesGrowthAbove15: boolean;
  timestamp: string;
}

export async function getTechnicalStates(): Promise<TechnicalState[]> {
  const rows = await query<any>(`
    SELECT stock_code, stock_name, above_50dma, above_200dma, dma50_above_200,
           near_52week_high, near_52week_low, profit_growth_above_15, sales_growth_above_15, recorded_at
    FROM technical_states
  `);

  return rows.map(row => ({
    stockCode: row.stock_code,
    stockName: row.stock_name,
    above50DMA: row.above_50dma,
    above200DMA: row.above_200dma,
    dma50Above200: row.dma50_above_200,
    near52WeekHigh: row.near_52week_high,
    near52WeekLow: row.near_52week_low,
    profitGrowthAbove15: row.profit_growth_above_15,
    salesGrowthAbove15: row.sales_growth_above_15,
    timestamp: row.recorded_at?.toISOString() || new Date().toISOString(),
  }));
}

export async function saveTechnicalStates(states: TechnicalState[]): Promise<void> {
  // Upsert only what the caller sent, so a visit that didn't load everything
  // (e.g. F&O data failed) can't erase other states. Rows for exited stocks
  // are harmless — alerts only show for codes currently tracked.
  for (const state of states) {
    await query(`
      INSERT INTO technical_states (
        stock_code, stock_name, above_50dma, above_200dma, dma50_above_200,
        near_52week_high, near_52week_low, profit_growth_above_15, sales_growth_above_15
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      ON CONFLICT (stock_code) DO UPDATE SET
        stock_name = $2, above_50dma = $3, above_200dma = $4, dma50_above_200 = $5,
        near_52week_high = $6, near_52week_low = $7, profit_growth_above_15 = $8,
        sales_growth_above_15 = $9, recorded_at = NOW()
    `, [
      state.stockCode,
      state.stockName,
      state.above50DMA,
      state.above200DMA,
      state.dma50Above200,
      state.near52WeekHigh,
      state.near52WeekLow,
      state.profitGrowthAbove15,
      state.salesGrowthAbove15,
    ]);
  }
}

// ============ Dashboard Alerts ============

export interface DashboardAlert {
  id: string;
  stockCode: string;
  stockName: string;
  alertType: string;
  message: string;
  currentPrice: number;
  thresholdValue: number;
  changePercent: number;
  triggeredAt: string;
  isRead: boolean;
  createdAt: string;
}

export async function getAlerts(): Promise<DashboardAlert[]> {
  const rows = await query<any>(`
    SELECT id, stock_code, stock_name, alert_type, message, current_price,
           threshold_value, change_percent, triggered_at, is_read, created_at
    FROM dashboard_alerts
    WHERE created_at > NOW() - INTERVAL '24 hours'
    ORDER BY created_at DESC
  `);

  return rows.map(row => ({
    id: row.id,
    stockCode: row.stock_code,
    stockName: row.stock_name,
    alertType: row.alert_type,
    message: row.message,
    currentPrice: Number(row.current_price),
    thresholdValue: Number(row.threshold_value),
    changePercent: Number(row.change_percent),
    triggeredAt: row.triggered_at?.toISOString() || '',
    isRead: row.is_read,
    createdAt: row.created_at?.toISOString() || '',
  }));
}

export async function saveAlerts(alerts: Omit<DashboardAlert, 'id' | 'createdAt'>[]): Promise<void> {
  for (const alert of alerts) {
    // Check if alert already exists (by stockCode + alertType + triggeredAt)
    const existing = await queryOne(`
      SELECT id FROM dashboard_alerts
      WHERE stock_code = $1 AND alert_type = $2 AND triggered_at = $3
    `, [alert.stockCode, alert.alertType, alert.triggeredAt]);

    if (!existing) {
      await query(`
        INSERT INTO dashboard_alerts (
          stock_code, stock_name, alert_type, message, current_price,
          threshold_value, change_percent, triggered_at, is_read
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      `, [
        alert.stockCode,
        alert.stockName,
        alert.alertType,
        alert.message,
        alert.currentPrice,
        alert.thresholdValue,
        alert.changePercent,
        alert.triggeredAt,
        alert.isRead,
      ]);
    }
  }
}

export async function markAlertRead(alertId: string): Promise<void> {
  await query(`UPDATE dashboard_alerts SET is_read = TRUE WHERE id = $1`, [alertId]);
}

// ============ Cache ============

export async function getCache<T>(key: string): Promise<T | null> {
  const row = await queryOne<any>(`
    SELECT value FROM cache
    WHERE key = $1 AND (expires_at IS NULL OR expires_at > NOW())
  `, [key]);

  return row?.value || null;
}

export async function setCache(key: string, value: any, ttlSeconds?: number): Promise<void> {
  const expiresAt = ttlSeconds
    ? new Date(Date.now() + ttlSeconds * 1000).toISOString()
    : null;

  await query(`
    INSERT INTO cache (key, value, expires_at)
    VALUES ($1, $2, $3)
    ON CONFLICT (key) DO UPDATE SET
      value = $2,
      expires_at = $3,
      created_at = NOW()
  `, [key, JSON.stringify(value), expiresAt]);
}

export async function deleteCache(key: string): Promise<void> {
  await query(`DELETE FROM cache WHERE key = $1`, [key]);
}

// ============ Team Members ============

async function ensureTeamMembersTable(): Promise<void> {
  await query(`
    CREATE TABLE IF NOT EXISTS team_members (
      id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
      name VARCHAR(100) NOT NULL UNIQUE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    )
  `);
}

export async function getTeamMembers(): Promise<{ id: string; name: string }[]> {
  await ensureTeamMembersTable();
  const rows = await query<any>(`SELECT id, name FROM team_members ORDER BY name ASC`);
  return rows.map(r => ({ id: r.id, name: r.name }));
}

export async function addTeamMember(name: string): Promise<{ id: string; name: string }> {
  await ensureTeamMembersTable();
  const rows = await query<any>(
    `INSERT INTO team_members (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id, name`,
    [name.trim()]
  );
  return { id: rows[0].id, name: rows[0].name };
}

export async function deleteTeamMember(id: string): Promise<boolean> {
  const rows = await query<any>(`DELETE FROM team_members WHERE id = $1 RETURNING id`, [id]);
  return rows.length > 0;
}

// ============ Analyst Company Visibility ============
//
// Analysts cannot see companies whose invested amount is below the threshold
// unless an admin has flipped visibility for that specific company. The
// override table stores the explicit overrides; absence falls back to the
// default rule. The threshold is set in Admin → Operations settings.

export const ANALYST_MIN_INVESTED_KEY = 'analyst_min_invested';
export const DEFAULT_ANALYST_MIN_INVESTED = 2_000_000; // ₹20 lakh

// Loaded by getAnalystOverrides(), which every caller awaits before using
// isVisibleToAnalyst(), so the sync check always sees the current setting.
let analystThreshold = DEFAULT_ANALYST_MIN_INVESTED;
let analystThresholdAt = 0;

export function clearAnalystThresholdCache(): void {
  analystThresholdAt = 0;
}

export async function getAnalystThreshold(): Promise<number> {
  if (Date.now() - analystThresholdAt > 60_000) {
    const raw = await getSetting(ANALYST_MIN_INVESTED_KEY);
    const n = raw != null && raw !== '' ? Number(raw) : NaN;
    analystThreshold = Number.isFinite(n) && n >= 0 ? n : DEFAULT_ANALYST_MIN_INVESTED;
    analystThresholdAt = Date.now();
  }
  return analystThreshold;
}

export async function getAnalystOverrides(): Promise<Record<string, boolean>> {
  await getAnalystThreshold();
  const rows = await query<{ code: string; visible: boolean }>(
    `SELECT code, visible FROM analyst_company_overrides`
  );
  const map: Record<string, boolean> = {};
  for (const r of rows) map[r.code] = r.visible;
  return map;
}

export async function setAnalystOverride(code: string, visible: boolean): Promise<void> {
  await query(
    `INSERT INTO analyst_company_overrides (code, visible)
     VALUES ($1, $2)
     ON CONFLICT (code) DO UPDATE SET visible = EXCLUDED.visible, updated_at = NOW()`,
    [code, visible]
  );
}

export async function clearAnalystOverride(code: string): Promise<void> {
  await query(`DELETE FROM analyst_company_overrides WHERE code = $1`, [code]);
}

export function isVisibleToAnalyst(
  investedAmount: number,
  code: string | null,
  overrides: Record<string, boolean>
): boolean {
  if (code && code in overrides) return overrides[code];
  return investedAmount >= analystThreshold;
}
