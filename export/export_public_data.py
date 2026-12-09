#!/usr/bin/env python3
"""Export approved, QA-checked deal data from the internal MySQL database to a
static JSON file that the public website reads.

The public site never talks to the database. This script runs on a schedule
(cron) on a machine inside your network, and only its output file is uploaded.

    python export_public_data.py                 # reads export/.env
    python export_public_data.py --env-file /path/to/.env --force

Outputs
    site/data/deals.json          what the public sees
    export/out/qa_report_<date>.csv   deals held back or flagged (internal only)
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sys
from collections import defaultdict
from datetime import date, datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SQL_DIR = HERE / "sql"
DEFAULT_OUT = ROOT / "site" / "data" / "deals.json"
QA_DIR = HERE / "out"

# ---------------------------------------------------------------------------
# What may be published. Change these settings, not the SQL.
# ---------------------------------------------------------------------------
START_YEAR = 2017

# deal_toptype values that are published (taken from your "Double Checking All" query).
PUBLIC_TOPTYPES = (2, 3, 5, 6, 8, 14, 15, 16, 17, 18, 19, 20, 21)

# Display names for deal_toptype. TODO: fill in from your reference table.
# Anything missing shows as "Deal type <id>".
TOPTYPE_LABELS: dict[int, str] = {
    2: "Venture capital",
}

# deal_firm_type 1 is the issuer. Other roles listed here are published by name.
# Investment firms (6, 7, 8, 14, 15) are left out on purpose: decide with your
# manager whether investor names may be public before adding them.
ISSUER_ROLE = 1
PUBLIC_FIRM_ROLES: dict[int, str] = {
    4: "Law firm",
    5: "Advisor / underwriter",
    13: "Fairness advisor",
    17: "Finder",
}

# QA checks that HOLD A DEAL BACK from the public file. Others only go in the report.
BLOCKING_CHECKS = {"size_missing", "sources_sum_mismatch", "equity_debt_mismatch"}

# Refuse to publish if the deal count drops by more than this vs the last export
# (protects against a broken query publishing an empty site). Override with --force.
MAX_DROP = 0.20

NOT_EXEMPT_LABEL = "Not Exempt or Not Available"


# ---------------------------------------------------------------------------
# Database
# ---------------------------------------------------------------------------
def load_env(path: Path) -> None:
    """Minimal .env reader so the script needs no extra packages."""
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def connect():
    import pymysql  # imported here so make_sample_data.py works without it

    conn = pymysql.connect(
        host=os.environ.get("DB_HOST", "127.0.0.1"),
        port=int(os.environ.get("DB_PORT", "3306")),
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
        database=os.environ["DB_NAME"],
        charset="utf8mb4",
        cursorclass=pymysql.cursors.DictCursor,
        read_timeout=600,
    )
    with conn.cursor() as cur:
        cur.execute("SET SESSION TRANSACTION READ ONLY")
        # Stop any single query after 5 minutes instead of hanging the DB.
        for stmt in ("SET SESSION MAX_EXECUTION_TIME=300000",      # MySQL
                     "SET SESSION max_statement_time=300"):        # MariaDB
            try:
                cur.execute(stmt)
                break
            except Exception:
                continue
    return conn


def read_sql(name: str, **fmt) -> str:
    text = (SQL_DIR / name).read_text()
    # Drop comment lines so % signs in comments never confuse parameter binding.
    lines = [l for l in text.splitlines() if not l.lstrip().startswith("--")]
    return "\n".join(lines).format(**fmt)


def fetch_all(conn) -> tuple[list, list, list]:
    """Run the three export queries one year at a time (keeps each query small)."""
    toptypes = ",".join(str(int(t)) for t in PUBLIC_TOPTYPES)
    roles = ",".join(str(int(r)) for r in [ISSUER_ROLE, *PUBLIC_FIRM_ROLES])
    q_deals = read_sql("deals.sql", toptypes=toptypes)
    q_sources = read_sql("funding_sources.sql", toptypes=toptypes)
    q_firms = read_sql("firms.sql", toptypes=toptypes, roles=roles)

    deals, sources, firms = [], [], []
    today = date.today()
    for year in range(START_YEAR, today.year + 1):
        params = {"start": f"{year}-01-01",
                  "end": min(date(year, 12, 31), today).isoformat()}
        with conn.cursor() as cur:
            cur.execute(q_deals, params); deals += cur.fetchall()
            cur.execute(q_sources, params); sources += cur.fetchall()
            cur.execute(q_firms, params); firms += cur.fetchall()
        print(f"  {year}: {len(deals):>6} deals so far", file=sys.stderr)
    return deals, sources, firms


# ---------------------------------------------------------------------------
# Assemble + QA (pure Python, also used by make_sample_data.py)
# ---------------------------------------------------------------------------
def _num(x):
    return None if x is None else float(x)


def _iso(d):
    return d.isoformat() if hasattr(d, "isoformat") else str(d)[:10]


def assemble(deal_rows, source_rows, firm_rows, toptype_labels=None):
    """Turn raw query rows into public deal records + a QA issue list."""
    toptype_labels = toptype_labels or TOPTYPE_LABELS
    by_deal_sources = defaultdict(list)
    for r in source_rows:
        by_deal_sources[r["deal_id"]].append(r)
    by_deal_firms = defaultdict(list)
    for r in firm_rows:
        by_deal_firms[r["deal_id"]].append(r)

    published, issues = [], []
    seen = set()
    for r in deal_rows:
        did = r["deal_id"]
        if did in seen:
            continue
        seen.add(did)
        problems = []  # (check, detail)

        size = _num(r["deal_size"])
        fx = _num(r["deal_exrate"])
        if not fx:
            problems.append(("fx_missing", "deal_exrate is empty; assumed CAD (1.0)"))
            fx = 1.0
        equity, debt = _num(r.get("deal_equity_amount")), _num(r.get("deal_debt_amount"))
        exempt = str(r.get("deal_exempt") or "").upper().startswith("Y")

        if size is None:
            problems.append(("size_missing", "deal_size is NULL"))

        srcs = by_deal_sources.get(did, [])
        if srcs and size is not None:
            total = sum(_num(s["amount"]) or 0 for s in srcs)
            if abs(total - size) > max(1.0, size * 0.001):
                problems.append(("sources_sum_mismatch",
                                 f"funding sources {total:,.0f} vs deal_size {size:,.0f}"))
        if exempt and not srcs:
            problems.append(("exempt_no_sources", "exempt deal with no funding sources"))
        if exempt and any((s.get("exemption") or "") == NOT_EXEMPT_LABEL for s in srcs):
            problems.append(("not_exempt_type", f"source marked '{NOT_EXEMPT_LABEL}'"))
        if size is not None and (equity is not None or debt is not None):
            split = (equity or 0) + (debt or 0)
            if abs(split - size) > max(1.0, size * 0.001):
                problems.append(("equity_debt_mismatch",
                                 f"equity+debt {split:,.0f} vs deal_size {size:,.0f}"))

        firms = by_deal_firms.get(did, [])
        issuers = [f["name"] for f in firms if f["role_id"] == ISSUER_ROLE]
        if not issuers:
            problems.append(("issuer_missing", "no deal_firm_type 1 (issuer) linked"))

        for check, detail in problems:
            issues.append({
                "deal_id": did, "deal_title": r["deal_title"],
                "close_date": _iso(r["deal_close_date"]),
                "action": "held back" if check in BLOCKING_CHECKS else "published",
                "check": check, "detail": detail,
            })
        if any(c in BLOCKING_CHECKS for c, _ in problems):
            continue

        advisors, seen_adv = [], set()
        for f in firms:
            role = PUBLIC_FIRM_ROLES.get(f["role_id"])
            if role and (role, f["name"]) not in seen_adv:
                seen_adv.add((role, f["name"]))
                advisors.append({"role": role, "name": f["name"]})

        exemptions = [{
            "name": s.get("exemption") or "Unspecified",
            "jurisdiction": s.get("jurisdiction") or "Unspecified",
            "amount_cad": round((_num(s["amount"]) or 0) * fx),
        } for s in srcs]

        toptype = r["deal_toptype"]
        published.append({
            "id": did,
            "title": r["deal_title"],
            "date": _iso(r["deal_close_date"]),
            "issuer": issuers[0] if issuers else None,
            "type": toptype_labels.get(toptype, f"Deal type {toptype}"),
            "exempt": exempt,
            "province": r.get("province"),
            "asset_province": r.get("asset_province"),
            "sector": r.get("sector"),
            "top_sector": r.get("top_sector"),
            "vertical": r.get("vertical"),
            "exchange": r.get("exchange"),
            "size_cad": round(size * fx),
            "fx": fx if fx != 1.0 else None,
            "equity_cad": None if equity is None else round(equity * fx),
            "debt_cad": None if debt is None else round(debt * fx),
            "exemptions": exemptions,
            "advisors": advisors,
        })

    published.sort(key=lambda d: (d["date"], d["id"]), reverse=True)
    return published, issues


# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------
def write_outputs(deals, issues, out_path: Path, *, sample=False, force=False):
    out_path.parent.mkdir(parents=True, exist_ok=True)

    if out_path.exists() and not force:
        try:
            previous = json.loads(out_path.read_text()).get("count", 0)
        except Exception:
            previous = 0
        if previous and len(deals) < previous * (1 - MAX_DROP):
            sys.exit(f"ABORT: {len(deals)} deals vs {previous} last time "
                     f"(> {MAX_DROP:.0%} drop). Nothing published. Use --force if expected.")

    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "sample": sample,
        "currency": "CAD",
        "count": len(deals),
        "deals": deals,
    }
    tmp = out_path.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False))
    tmp.replace(out_path)  # atomic: the site never sees a half-written file

    QA_DIR.mkdir(parents=True, exist_ok=True)
    report = QA_DIR / f"qa_report_{date.today().isoformat()}.csv"
    with report.open("w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=["deal_id", "deal_title", "close_date",
                                           "action", "check", "detail"])
        w.writeheader()
        w.writerows(issues)

    held = len({i["deal_id"] for i in issues if i["action"] == "held back"})
    print(f"Published {len(deals)} deals -> {out_path}")
    print(f"Held back {held} deals; {len(issues)} QA issues -> {report}")


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--env-file", type=Path, default=HERE / ".env")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--force", action="store_true",
                    help="publish even if the deal count dropped sharply")
    args = ap.parse_args()

    load_env(args.env_file)
    conn = connect()
    try:
        deal_rows, source_rows, firm_rows = fetch_all(conn)
    finally:
        conn.close()
    deals, issues = assemble(deal_rows, source_rows, firm_rows)
    write_outputs(deals, issues, args.out, force=args.force)


if __name__ == "__main__":
    main()
