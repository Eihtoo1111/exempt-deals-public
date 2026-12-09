# Exempt Financings Explorer (public site prototype)

A public website for the exempt-financing data in the internal MySQL database,
built so the public **never touches the database**.

```
 Internal MySQL ──► export_public_data.py ──► site/data/deals.json ──► Cloudflare Pages ──► public
 (stays private)    read-only login,           approved fields only     static files, cached,
                    runs on a schedule,        + QA report (internal)   behind Cloudflare bot rules
                    QA checks hold back bad deals
```

Bots can hammer the public site all day: they only ever get cached static files.
The database has no public connection to attack.

## Try the demo (no database needed)

```bash
cd export && python3 make_sample_data.py      # writes FICTIONAL data to site/data/deals.json
cd ../site && python3 -m http.server 8765     # open http://127.0.0.1:8765
```

## Folder layout

| Path | What it is |
|---|---|
| `site/` | The public website (plain HTML/CSS/JS, no build step). This whole folder is what gets uploaded. |
| `site/_headers` | Security headers Cloudflare Pages adds to every page. |
| `export/export_public_data.py` | Pulls approved data from MySQL, runs QA checks, writes `site/data/deals.json`. **All "what may be public" settings are at the top of this file.** |
| `export/sql/*.sql` | The three export queries, plus a one-time read-only user setup and optional index suggestions. |
| `export/out/` | QA reports (`qa_report_<date>.csv`). Internal only, never uploaded. |
| `export/make_sample_data.py` | Fake data for demos. |
| `deploy.sh` | Export + upload in one step, for cron. |

## Connecting the real database

1. **Read-only login.** Ask whoever administers the DB to run `export/sql/setup_readonly_user.sql`
   (replace `your_db_name` and the password). This login can only `SELECT` from 9 tables.
2. **Credentials.** `cp export/.env.example export/.env` and fill it in. `.env` is git-ignored.
3. **Install the MySQL driver.** `pip install -r export/requirements.txt`
4. **Check the things I had to guess** (I only had your checking queries to go on):
   - `ref_exchange.exchange_name` in `export/sql/deals.sql`: change it if the column is named differently.
   - `TOPTYPE_LABELS` in `export_public_data.py`: names for each `deal_toptype` (only 2 = venture capital is filled in).
   - `PUBLIC_TOPTYPES`: copied from your "Double Checking All" query.
   - `PUBLIC_FIRM_ROLES`: law firms, advisors/underwriters, fairness advisors and finders are published;
     investment firms (investors) are left out until someone decides they may be public.
5. **Run it:** `python3 export/export_public_data.py`, then open `export/out/qa_report_<date>.csv`.

## The QA gate (your checking queries, automated)

Every export runs the same checks you do by hand. Deals failing a **blocking** check are
held back from the public file and listed in the QA report for fixing; the rest are listed but still published.

| Check | Based on your query | Default |
|---|---|---|
| `size_missing` | Checking Individual Deal - NULL Deal SIZE | held back |
| `sources_sum_mismatch` | Checking province sources breakdowns to match | held back |
| `equity_debt_mismatch` | CHECKING E + D = TOTAL | held back |
| `exempt_no_sources` | Exempt Deal Y with no sources | reported |
| `not_exempt_type` | Check Missing Type ("Not Exempt or Not Available") | reported |
| `issuer_missing` | Deals with missing dealfirm_id | reported |
| `fx_missing` | (deal_exrate empty, assumed CAD) | reported |

Change which checks block in `BLOCKING_CHECKS`. The export also **refuses to publish** if the deal
count drops more than 20% from the last run, so a broken query can't empty the live site (`--force` overrides).

## Publishing on Cloudflare Pages

1. In Cloudflare: **Workers & Pages → Create → Pages → Direct upload**, name it `exempt-deals`.
2. Create an API token with only **Cloudflare Pages: Edit**.
3. On the machine that runs the export (ideally the DB server itself):
   ```bash
   export CLOUDFLARE_API_TOKEN=...  CLOUDFLARE_ACCOUNT_ID=...
   ./deploy.sh
   ```
4. Schedule it. Hourly feels close to live; daily is fine too:
   ```
   0 * * * *  cd /path/to/exempt-deals-public && ./deploy.sh >> export/out/deploy.log 2>&1
   ```
5. Add your custom domain under the Pages project → Custom domains.

## Cloudflare settings against bots

- **Security → Bots:** turn on Bot Fight Mode and "Block AI bots" (if you don't want AI scrapers).
- **Security → WAF → Rate limiting:** e.g. more than 60 requests/min to `/data/*` from one IP → block for 10 min.
- **Security → WAF → Managed rules:** on (free tier has the core set).
- **phpMyAdmin / any DB admin page:** put it behind **Zero Trust → Access** (free up to 50 users), so only
  staff who log in with work email can even load it. This is likely what the bots are already probing.
- **The DB server:** port 3306 must not be open to the internet. Allow only localhost or the office/VPN IP.
- `robots.txt` asks polite crawlers to skip `/data/`. Bad bots ignore it; the rules above do the blocking.

## Before going public: get these approved

- [ ] Management sign-off on publishing, and on which fields are public.
- [ ] Check the SEDAR+ terms of use and CPE's own data licensing allow republishing this compiled data.
- [ ] Confirm nothing from purchaser-level information (Schedule 1 of Form 45-106F1) is in the export. It is
      confidential and goes only to regulators.
- [ ] Review the first QA report and fix the held-back deals.
- [ ] Replace the generic title and footnote in `site/index.html` with CPE's branding and disclaimer.

## Later: truly live data

If hourly isn't live enough, add a small read-only API (e.g. a Cloudflare Worker reading from a **read
replica**, never the main DB) with Cloudflare caching in front. Start with the static version: it's
cheaper, safer, and most visitors can't tell the difference between hourly and live.
