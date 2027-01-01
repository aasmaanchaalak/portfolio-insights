# Portfolio Insights - Claude Documentation

## 🧹 Latest Changes
- **NEW**: Excluded stocks (Admin → Operations settings, `app_settings` key `excluded_stocks`, `getExclusionCheck` in `lib/exclusions.ts`): holdings left out of everything the app shows as a current holding and every weight. Filtered on read in `lib/portfolioResponse.ts`, `/api/accounts`, `/api/share/portfolio`, and `/api/exits` + `/api/ledger` with `?calc=1` (Dashboard returns). Raw holdings, the Ledger and Exits tabs, the time-weighted index, value history (`/api/portfolio-history` adds their value back) and push alerts still include them.
- **NEW**: Strategy buckets (Positioning → Strategy) are edited in Admin → Strategy Buckets (`app/components/StrategySettings.tsx`, `/api/settings/strategies`, `lib/strategies.ts`; JSON in `app_settings` key `strategy_buckets`, defaults in `types/positioning.ts`). Stocks store the id, so renames need no data change; removing one with stocks requires choosing where they move. A stock with no strategy has `NO_STRATEGY` (`'none'`), also the default for newly positioned stocks; the Dashboard shows these as "Not set". Client code reads the list with `useStrategies()`. The Portfolio page's **Strategy** column (and CSV column, and drawer → Details) replaced the older `stock_buckets` field (Long Term / Short Term / Special Situation), whose table and API remain but aren't shown.
- **NEW**: Dashboard → Portfolio Positioning shows **By Market Cap** instead of By Conviction (bands from `lib/metricDistribution.ts`; weights only, all holdings). Conviction itself stays on stocks and in the portfolio filters.
- **NEW**: DMA push alerts fire both ways: below the 50/200 DMA, and back above it (by 0.5%, to avoid repeats at the line).
- **NEW**: Analysis → Quality Trends shows, below the trend chart, the selected metric's **distribution** (portfolio weightage and stocks per bucket, e.g. ROCE low/medium/high, micro/small/mid/large cap) and, in the summary row above the chart, its simple average and median (`app/components/MetricDistribution.tsx`; bucket cut-offs in `lib/metricDistribution.ts`). Current holdings at live prices only, never stored or trended. Top 5 concentration uses position-size buckets. Market cap stays hidden from analysts.
- **NEW**: Bonus / split (PF Data → Bonus / split, `app/components/CorporateActions.tsx`, `/api/corporate-actions`, `lib/corporateActions.ts`, table `corporate_actions`). Recording one (factor: bonus a:b → (a+b)/b; split FV a→b → a/b) adjusts what's still pre-ex: holdings rows at the pre-ex quantity (merged, account rows, F&O account; rewritten in place so upload times stay), Screener price/50/200 DMA if uploaded before the ex-date, entry price, 1-April price, open price alerts, and today's live quote's previous close on the ex-date (also in every live refresh that day). For 45 days, statements still at the pre-ex quantity are scaled before saving (`adjustStatement` in `saveHoldingsSnapshot`), so the ledger records one bonus entry; a transactions upload skips BONUS rows for the stock. Pre-ex quantity comes from the last ledger statement before the ex-date. No undo.
- **NEW**: Analysis → **Map** tab (`app/components/MapView.tsx`): HQs, plants, offices, R&D and warehouses of our investments on India's map, coloured by segment (Public / Private; HQ = square). Plain SVG, no map library: state outlines pre-projected in `public/maps/india-states.json` (datameet states, simplified; equirectangular with cos 22° — the same projection is in the component). City search uses `public/maps/india-cities.json` (GeoNames towns of 5,000+, ASCII names; old names like Mysore/Bangalore aliased), or a point is picked on the map. Locations in `company_locations` (`lib/locations.ts`, auto-created), not tied to holdings, so private companies and exits can be shown; company picker suggests holdings, PE tracker and pipeline names. `/api/locations` (GET/POST/PUT/DELETE). Zoom (wheel, buttons), pan (drag), filters, company highlight. Analysts can view but not edit, without the holdings below their visibility threshold (filtered in `/api/locations`).
- **NEW**: Stock drawer → Details has a **Realised** section after Position (`RealisedSection` in `app/components/drawer/StockDetailsTab.tsx`): realised P&L, return on shares sold, shares sold, proceeds, total P&L (realised + unrealised) and the list of sales — full exits (`realized_exits`) and partial sells (ledger), via `/api/exits?codes=NSE,BSE`. Hidden from analysts.
- **NEW**: One return method for every Dashboard window (`periodReturn` in `lib/periodReturns.ts`): Weekly, Monthly, Yearly, YTD (FY) cards and Return Drivers (1M / 3M / YTD / 1Y / All time; 6M replaced by YTD). Return = Σ gain ÷ Σ start value: shares held at the window start move by the stock's return (entry price if bought inside it; YTD uses 1-April prices), ledger buys inside the window from their cost, partial sells (ledger) and full exits (`realized_exits`) inside the window from their start value to the sale. Exits' window start prices come from Yahoo daily closes (`lib/exitPrices.ts`, cached per stock per day in `cache`); YTD uses `fy_start_price`. Return Drivers bars = each stock's gain ÷ start value, so they add up to the card (exited stocks shown as "(exited)"); 1D and the Today card stay a plain 1D move. `/api/exits` serves exits (+ window prices) and ledger partial sells. Analysis page: **Ledger** tab (`LedgerTable`) and **Exits** tab (`app/components/ExitsView.tsx`: realised P&L, return, holding period, CAGR; period filter; optional partial sells). Both hidden from analysts.
- **NEW**: Transaction ledger from the daily holdings statement (`lib/ledger.ts`, tables `pf_ledger_snapshots` + `pf_ledger`, auto-created; no backfill). Every save through `saveHoldingsSnapshot` (complete PF or transactions upload) is compared with the previous statement, per account when account rows exist (else combined): qty up + cost up → buy at implied price (Δcost ÷ Δqty); qty up, cost flat (±0.5%) → bonus/split; qty down → sell (cost removed = broker's drop in cost; sale price from the transactions upload, else last live/Screener price at upload, flagged est., else cost); qty flat, cost changed → adjustment. First statement = opening entries. A statement re-uploaded the same day replaces that day's entries. Dividends are left out. Each statement stores market value and net flow → time-weighted index (`twrIndex`). `/api/ledger` (analysts get only the TWR index); PF Data shows the Ledger table (`app/components/LedgerTable.tsx`). Returns using it: Portfolio IRR column = XIRR over dated ledger flows (`holdingReturn` in `lib/ledgerReturns.ts`; pre-ledger holding = one buy at avg cost on entry date), Dashboard YTD measures FY add-ons from their cost and counts partial sells as realised, Factsheet YTD is time-weighted from the ledger start (value snapshots before it).
- **NEW**: Forward Metrics target price per year (`deriveForwardTargetDetails` in `lib/fiscalYear.ts`, drives every forward IRR): **P/B** (book value ₹ Cr × target P/B ÷ shares) whenever book value and P/B are filled in; otherwise **P/E** (EPS × P/E) > **EV/EBITDA** ((EBITDA × multiple − net debt) ÷ shares) > **P/S** (revenue × P/S ÷ shares). New locked rows `sales` (Revenue), `ps`, `bookValue`, `pb` are added to existing grids on open. Dashboard Technical Alerts hide stored alerts that contradict the stock's current state (DMA side, 52w, below cost), so a whipsaw never shows on both sides. Weakening also hides stocks up today, and Strengthening hides stocks down today.
- **NEW**: The phone Add list (Portfolio page, Add lens) also shows open pipeline ideas under "From pipeline" when any forward IRR in the window is 20%+ or the price is at/below the idea's price alert (`pipelineAddRows` in `app/page.tsx`; not closed, not tagged Exited, not held; price = screener/live, else the pipeline's cached close). Each row says why it's there; the lens count includes them.
- **NEW**: PF Data has two uploads: **Upload complete PF** (as before) and **Upload transactions** (`app/components/PfTransactionsUpload.tsx` → `/api/pf-transactions`, `lib/pfTransactions.ts`). Transactions = GridKey's transaction report (.xlsx, one per portfolio; portfolio read from the "Portfolio Name/ID" header, matched to PF export account names) or a CSV (template on the page). Buys add at cost (amount incl. brokerage), sells keep the average, bonus at zero cost, dividends ignored. Preview first, then apply. Applied rows are stored by fingerprint in `pf_transactions` (auto-created) so re-uploads never double-apply; rows already in the last complete PF upload are detected from the report's Bal Qty per account (combined holdings without account rows: rows dated before that upload). Unmatched asset names are mapped by hand once (`pf:txn-asset-map` in `cache`). Both uploads save through `saveHoldingsSnapshot` (`lib/pfSnapshot.ts`): entry data for new stocks (first buy date/price from transactions), Exited-Watch + realised exit (actual sell price/date), F&O account rows, account split.
- **NEW**: F&O page ends with **Market positioning** from NSE end-of-day files (`lib/fo/market.ts`, `app/components/fo/FOMarket.tsx`): participant-wise OI (FII/Client/Pro index futures long %, index options net), advance/decline from the CM bhavcopy (mainboard only: EQ/BE/BZ series, INE ISINs, matches NSE's breadth), and the NSE MTF book (`mrg_trading_DDMMYY.zip`, lags a day). Tiles show day change and 1-year percentile; charts share one session axis with a 3M/6M/1Y toggle: FII long % with monthly expiries marked (last Tuesday since Sep 2025, earlier last Thursday; holiday → previous session), % advancing (daily + 10-day avg; the tile keeps the A/D ratio), MTF book with daily net flow bars (fresh − liquidated). Fetched by `.github/workflows/market-data.yml` at 18:30 IST weekdays → `/api/cron/market-data` (CRON_SECRET), which back-fills up to a year newest-first in ~45s chunks (the workflow re-calls while `remaining` > 0; 400 days kept in the `cache` table; holidays recorded in `missing`). NSE 403s when hit fast: requests are throttled with backoff, and `NSE_ARCHIVE_HOSTS` falls back from nsearchives to archives.nseindia.com. `/api/fo/market?refresh=1` refetches hourly at most if the latest day is missing. Both cron workflows call the Sagun (`APP_URL`/`CRON_SECRET`) and Shikherjee (`APP_URL_SHIKHERJEE`/`CRON_SECRET_SHIKHERJEE`) deployments.
- **NEW**: Ratios from the Screener upload, defined once in `lib/ratios.ts` (header aliases, label, format): EV/EBITDA, P/S, EV/Sales, GPM, OPM, NPM, ROE, ROA, inventory/receivable/payable days, cash conversion cycle, D/E, interest coverage (ROCE was already there as `roce`). All optional upload columns; they become Portfolio page columns (groups Profitability & Valuation, Operational, Solvency), range filters, footer stats, CSV export columns and stock drawer sections.
- **NEW**: Account splits. A combined PF export's per-account rows ("Portfolio" column) are kept in `pf_account_holdings` (`lib/accounts.ts`, migration 035, also auto-created); Admin → Accounts & Family Offices (`app/components/AccountsSettings.tsx`, `/api/accounts`) gives each account a display name and a family office. The Portfolio page's account selector (All / family office / single account) rebuilds holdings from those rows, so value, weight, gains and the footer are for the selection. Hidden from analysts. Value history, pledges, MTF and F&O stay combined / per stock.
- **NEW**: MTF flag per stock (`stock_mtf`, migration 034, `/api/mtf`): MTF column with inline editor, MTF badge, MTF filter, CSV column. Hidden from analysts.
- **NEW**: Portfolio table footer selector: Total (sums / value-weighted) or Min / Median / Mean / Max across displayed rows, or across the ticked rows when any are checked (label shows "N selected").
- **NEW**: Claude connector (remote MCP server) at `/api/mcp` — add it in Claude → Settings → Connectors → Add custom connector with `https://<app>/api/mcp`. Tools (`lib/mcp/tools.ts`): search/get/update forward model, notes and attachments for public portfolio stocks (theses), the same for PE tracker companies (valuation grid, communications log, attachments, checklist ticks like FY26 AR received via `update_pe_checklist`, thesis status/text/key drivers/break conditions (monitorables)/latest note via `update_pe_thesis`), and the pipeline (list/get/add/update/decide ideas, notes, attachments posted to the activity log, guidance tracker; pipeline tickers use the stock model tools), and the Map tab's company locations (list/add/update/delete, `lib/mcp/map.ts`; a city name is geocoded from `public/maps/india-cities.json`, aliases in `lib/cityAliases.ts`; not for analysts). A blank EPS in a stock model is derived as PAT ÷ shares (`deriveEpsFromPat` in `lib/fiscalYear.ts`) for the target price, the grid (grey placeholder) and the connector. Stateless JSON-RPC, no SDK. Auth is OAuth 2.1 run by the app itself (`lib/mcp/oauth.ts`): dynamic client registration `/api/oauth/register`, consent page `app/oauth/authorize/page.tsx` (normal login), `/api/oauth/token` (PKCE, rotating refresh), metadata under `app/.well-known/`. Tokens are hashed in `mcp_oauth_*` tables (migration 033, also auto-created) and act as the approving user — analysts don't see holdings below the visibility threshold. Set `APP_URL` if the public origin can't be inferred from headers.
- **NEW**: Nothing firm-specific is hardcoded. Firm Settings (public: name, short name, logo, app icon, benchmark) and Operations Settings (admin-only, `/api/settings/operations`: F&O portfolio name, analyst visibility threshold) live in `app_settings` via `lib/firmSettings.ts`. Logo and app icon are stored as data URLs; `app/firm-icon/route.ts` renders the icon (`lib/appIcon.tsx`), linked with a version from `appIconUrl()` so favicon caches refresh. Old migrations still seed Sagun values — leave them as-is.
- **NEW**: Stop-loss and price alerts (push, via the 10-min `/api/cron/alerts` run). Stop loss = 20% below avg buy (`STOP_LOSS_PCT` in `lib/stockAlerts.ts`; holdings already past it alert once). Price alerts are set in the stock drawer's Alerts tab (`app/components/drawer/AlertsTab.tsx`, `/api/price-alerts`, `lib/priceAlerts.ts`); direction is fixed from the live price at creation, and each fires once.
- **NEW**: F&O dashboard (`app/components/fo/`, `lib/fo/`) per `design_handoff_portfolio_insights/FO_BRIEF.md`. Data: Nuvama's single-day P&L report (xlsx, parsed in the browser on the F&O Data page — client details never uploaded), margin/cash typed in, and the F&O account's holdings from the PF Data rows of the portfolio set in Admin → Operations settings (`fo_portfolio`; the upload sums per-portfolio rows per stock for the main holdings). Between uploads legs are re-priced from live spot (futures ∝ spot, options by delta). Lot sizes and VaR haircuts come from NSE files. Visible to all roles, analysts included; uploads/purpose edits are manager/admin only. F&O section also shows on the Dashboard, and F&O underlyings join its Technical Alerts (levels from `lib/fo/technicals.ts`).
- **NEW**: Migrated from Redis to PostgreSQL for all data storage
- **NEW**: Admin Panel for user management (accessible to users with the admin flag)
- **NEW**: Firm Settings in Admin Panel — firm name, logo, benchmark index (stored in `app_settings`, see `lib/firmSettings.ts`)
- **NEW**: Role-based access control with two roles: `portfolio` (full access) and `analyst` (restricted)
- **NEW**: Analyst role restrictions - cannot see: invested amounts, portfolio value, quantity, absolute gains
- **NEW**: Email + Password authentication with allowlist (replaced hardcoded password)
- **NEW**: All API endpoints are now protected with JWT authentication
- **NEW**: Added Dashboard page with comprehensive portfolio metrics and technical alerts
- Dashboard is now the default landing page

---

## 📋 Portfolio Insights Website Structure

### 🏗️ Main Application Architecture
```
App Component (Main Router)
├── Navigation Bar (6 tabs)
├── Main Content Area
└── Shared State Management
```

### 📱 7 Main Pages/Components

#### 1. **Dashboard** (`Dashboard`) - NEW
- **Purpose**: Overview dashboard with portfolio metrics and technical alerts
- **Location**: `app/components/Dashboard.tsx`
- **Features**:
  - **Portfolio Overview Cards**: Total Value, Invested, Gain/Loss, Today's P&L, Weekly, Monthly
  - **Portfolio Metrics**: Weighted avg P/E, Profit Growth, Sales Growth, vs 50/200 DMA, 52W High/Low, RSI, Market Cap
  - **Technical Alerts**: Stocks below 50/200 DMA, Death/Golden Cross, near 52W high/low, big daily moves
  - **Gain/Loss Distribution**: Visual bar chart of portfolio performance ranges
  - **Sector Performance**: Top 5 gaining and losing sectors by 1M return
  - **Performance Leaderboard**: Top/Bottom 5 performers by gain %
  - **Technical Status Table**: DMA positions, 52W positions for all stocks
- **Alert Categories**:
  - Critical: Death Cross, Below 200 DMA
  - High: Below 50 DMA, Near 52W Low, Big Daily Drop
  - Positive: Golden Cross, Above 50/200 DMA
  - Info: Near 52W High, Big Daily Gain

#### 2. **Portfolio Insights** (`PortfolioInsightsPage`)
- **Purpose**: Main portfolio analysis dashboard
- **Features**: 
  - Interactive data table with all portfolio holdings
  - **NEW**: Portfolio Contribution % column (YTD return × weightage)
  - Filtering, sorting, column visibility controls
  - Remarks and assignment management
  - Range filters for advanced analysis
- **Data Source**: Combined GridKey + Screener data
- **Table**: Single functional table (`filteredAndSortedData`)

#### 3. **Analysis** (`AnalysisPage`)
- **Purpose**: Visual portfolio analysis and charts
- **Features**:
  - **Allocation Chart**: Holdings by value (with Show More/Less for all stocks)
  - **Performance Chart**: Gain/loss distribution with All-time/1Y toggle
  - **Growth Chart**: Top performers by profit/sales growth
  - **Sector Chart**: Industry allocation breakdown
  - **Sector Rotation**: Industry performance analysis
  - **Portfolio Value Chart**: Historical value tracking with CSV download
- **Charts**: 6 different chart types with interactive controls

#### 4. **Trend & Momentum** (`TrendMomentumPage`)
- **Purpose**: Technical analysis dashboard
- **Features**: Performance heatmaps, trend indicators
- **Data**: Uses return periods (1D, 1W, 1M, 3M, 6M, 1Y)

#### 5. **Screener Data** (`UploadPage`)
- **Purpose**: Upload and process Screener.in CSV files
- **Features**: File validation, CSV parsing, data processing
- **Updates**: Stock prices, returns, fundamentals

#### 6. **PF Data** (`GridKeyPage`; formerly "GridKey Data"). Screener, PF, Entry and F&O Data are sections of one manager-only **Data** page (page id `data`, `dataTab` state in `app/page.tsx`)
- **Purpose**: Upload GridKey CSV files for holdings data
- **Features**: Quantity and buy price processing
- **Updates**: Portfolio holdings, quantities, average buy prices

#### 7. **Entry Data** (`EntryDataPage`)
- **Purpose**: View and manage entry dates and prices for all holdings
- **Location**: `app/components/EntryDataPage.tsx`
- **Features**:
  - Table of all stocks with entry date/price
  - Filter by: All, Missing (no entry data), Recorded
  - Search by stock name or code
  - Inline editing of entry date and price
  - Highlights stocks with missing data in red
  - Pre-fills edit form with averageBuyPrice as default

---

## 🔄 Data Flow Architecture

### Data Sources
1. **Screener.in CSV**: Stock prices, returns, P/E ratios, growth metrics
2. **GridKey CSV**: Holdings quantities, average buy prices
3. **API Storage**: PostgreSQL backend for persistence

### Data Processing Pipeline
```
Screener Upload → Parse CSV → Store in PostgreSQL → Load on App Start
GridKey Upload → Parse CSV → Store in PostgreSQL → Combine with Screener Data
Combined Data → Calculate Amounts → Calculate Weightages → Calculate Portfolio Contribution
```

### Key Calculations
- **Current Amount**: `quantity × current_price`
- **Weightage**: `(current_amount / total_portfolio_value) × 100`
- **Portfolio Contribution**: `ytd_return × weightage / 100` (with 1Y→6M→3M fallback)
- **All-time Gain**: `((current_price - avg_buy_price) / avg_buy_price) × 100`

---

## 🎯 Recent Enhancements Added

### 1. Portfolio Contribution Feature
- **What**: Shows how much each stock contributes to overall portfolio performance
- **Where**: New column in Portfolio Insights table
- **Calculation**: YTD return × weightage percentage
- **Fallback Logic**: 1Y return → 6M return → 3M return

### 2. Performance Chart Modes
- **All-time Mode**: Total returns since purchase
- **1Y Mode**: Market returns over 1 year period (with fallback logic)
- **Toggle Buttons**: Switch between the two views

### 3. Show More in Allocation
- **Default**: Top 10 holdings by value
- **Enhanced**: Button to show all stocks with their percentages
- **Dynamic Title**: Updates to show current view

### 4. CSV Download for Portfolio Value
- **Feature**: Download historical portfolio value data
- **Format**: Date, Portfolio Value, Timestamp
- **Location**: Portfolio Value chart header

---

## 🗂️ Component Structure
- **Total Components**: 7 main page components
- **Single Table**: Only 1 functional table (in PortfolioInsightsPage)
- **Clean Architecture**: No unused/dead code remaining
- **Modular Design**: Each page handles specific functionality

---

## 🔐 Authentication & Authorization

### System Overview
- **Type**: Email + Password with Allowlist
- **Sessions**: JWT tokens stored in httpOnly cookies
- **API Protection**: All endpoints require authentication
- **Database**: PostgreSQL (migrated from Redis)

### User Roles
| Role | Description |
|------|-------------|
| `portfolio` | Full access to all data including financial amounts |
| `analyst` | Restricted: Cannot see invested amounts, portfolio value, quantity, absolute gains |

### Admin Panel
- **URL**: Admin tab in navigation (only visible to admin)
- **Admin**: any user with `users.is_admin = TRUE` (separate from role; gets manager access, exempt from device lock). First user to register on a fresh deployment becomes admin. Admins can grant/revoke admin for others. Admins can also remove the device lock for specific users (`users.device_lock_exempt`, migration 030) — exempt users can log in from any device and keep multiple sessions.
- **Features**: View all users, change user roles, firm settings (name, logo, benchmark)

### Auth Flow
1. **Registration**: Only emails in the `allowed_emails` table (managed in the Admin panel) can register (defaults to `analyst` role). New firm: `node scripts/setup-db.js <DATABASE_URL> admin@firm.com` creates the tables (from `scripts/schema.sql`) and allows the first email; regenerate the schema with `node scripts/export-schema.js` after a migration.
2. **Login**: Returns JWT access token (15 min) + refresh token (7 days)
3. **Session**: Stored in PostgreSQL with 7-day expiry
4. **Logout**: Clears cookies and database session

### Configuration
Edit `.env.local`:
```env
JWT_SECRET="your-secret-key"
DATABASE_URL="postgres://user:password@host:port/database"
```

### Key Files
| File | Purpose |
|------|---------|
| `lib/auth.ts` | Password hashing (bcrypt), JWT utilities |
| `lib/authMiddleware.ts` | `withAuth()` wrapper for API protection |
| `lib/queries.ts` | PostgreSQL queries (users, sessions, data) |
| `pages/api/auth/register.ts` | Registration (allowlist check) |
| `pages/api/auth/login.ts` | Login, issues JWT cookies |
| `pages/api/auth/verify.ts` | Validates current session |
| `pages/api/auth/logout.ts` | Clears session |
| `pages/api/auth/refresh.ts` | Refreshes access token |
| `pages/api/admin/users.ts` | Admin API for user management |
| `app/contexts/AuthContext.tsx` | React context for auth state |
| `app/components/LoginPage.tsx` | Login/Register UI |
| `app/components/AdminPanel.tsx` | Admin panel for user management |

### Database Tables (PostgreSQL)
- `users` - User data (email, passwordHash, name, role, timestamps)
- `sessions` - Session data with expiry

### Security Features
- Passwords hashed with bcrypt (cost factor 12)
- JWT in httpOnly cookies (XSS protection)
- Short-lived access tokens (15 min)
- Session invalidation on logout
- Email allowlist for registration
- Role-based data access restrictions

---

## 🚀 Development Commands
- **Development**: `npm run dev`
- **Build**: `npm run build`
- **Start**: `npm start`
- **Lint**: `npm run lint`

---

## 📁 Project Structure
```
portfolio-insights/
├── app/
│   ├── page.tsx              # Main application file
│   ├── layout.tsx            # Root layout with AuthProvider
│   ├── providers.tsx         # Client-side providers wrapper
│   ├── globals.css           # Styling
│   ├── contexts/
│   │   └── AuthContext.tsx   # Authentication context (with roles)
│   └── components/
│       ├── Dashboard.tsx     # Dashboard component
│       ├── AdminPanel.tsx    # Admin panel for user management
│       └── LoginPage.tsx     # Login/Register UI
├── pages/api/
│   ├── auth/                 # Auth endpoints (register, login, verify, logout, refresh)
│   ├── admin/
│   │   └── users.ts          # Admin API for user management
│   ├── portfolio.ts          # Portfolio data (protected)
│   ├── gridkey.ts            # Holdings data (protected)
│   └── ...                   # Other protected endpoints
├── lib/
│   ├── db.ts                 # PostgreSQL connection
│   ├── queries.ts            # All PostgreSQL queries
│   ├── auth.ts               # Auth utilities (JWT, bcrypt)
│   └── authMiddleware.ts     # withAuth() API wrapper
├── scripts/migrations/       # Database migrations
│   ├── 003_redis_to_postgres.sql  # Main data migration
│   └── 004_add_user_roles.sql     # Role-based access control
├── types/
│   └── auth.ts               # Auth TypeScript interfaces
├── types.ts                  # Main TypeScript definitions
├── package.json              # Dependencies
└── CLAUDE.md                 # This documentation
```

---

*Documentation generated and maintained by Claude*