#!/usr/bin/env python3
"""Generate FICTIONAL demo data so the site can be shown without the real database.

It builds rows shaped like the three export queries and runs them through the
same assemble() + QA code the real export uses, including a few deliberately
broken deals so the QA report has something in it.

    python make_sample_data.py
"""
import random
from datetime import date, timedelta

from export_public_data import DEFAULT_OUT, ISSUER_ROLE, assemble, write_outputs

rng = random.Random(42)

PROVINCES = [("Ontario", 30), ("British Columbia", 26), ("Alberta", 14), ("Quebec", 12),
             ("Saskatchewan", 4), ("Manitoba", 3), ("Nova Scotia", 3), ("New Brunswick", 2),
             ("Newfoundland and Labrador", 2), ("Yukon", 1), ("United States", 3)]
SECTORS = [("Mining", "Resources", 30), ("Technology", "Technology", 18),
           ("Life Sciences", "Healthcare", 10), ("Oil & Gas", "Resources", 9),
           ("Clean Technology", "Technology", 7), ("Real Estate", "Real Estate", 8),
           ("Financial Services", "Financials", 6), ("Consumer Products", "Consumer", 6),
           ("Cannabis", "Consumer", 4), ("Industrials", "Industrials", 2)]
VERTICALS = ["Gold", "Copper", "Lithium", "Software", "Biotech", "Fintech", "Energy Storage",
             "Residential", "Commercial", "Food & Beverage", "Uranium", "AI / Data"]
EXCHANGES = [("TSX Venture", 40), ("CSE", 25), ("TSX", 10), ("Not listed", 25)]
TOPTYPES = {2: "Venture capital", 3: "Private placement", 5: "Brokered placement",
            6: "Non-brokered placement", 15: "Flow-through", 16: "Debt financing"}
EXEMPTIONS = [("NI 45-106 2.3 Accredited investor", 50),
              ("NI 45-106 2.5 Family, friends & business associates", 12),
              ("NI 45-106 2.9 Offering memorandum", 10),
              ("NI 45-106 2.10 Minimum amount investment", 6),
              ("NI 45-106 2.14 Securities for debt", 6),
              ("NI 45-106 5A.2 Listed issuer financing (LIFE)", 8),
              ("NI 45-106 2.12 Asset acquisition", 4)]
ADVISOR_ROLES = {4: "law", 5: "adv", 17: "finder"}

# Deliberately fictional name parts.
PRE = ["Aldervale", "Borealis", "Cobalt Ridge", "Driftwood", "Emberline", "Frostpeak",
       "Granite Hollow", "Harbourlight", "Ironwood", "Juniper Bay", "Kestrel", "Lakeshore",
       "Maplecrest", "Northgate", "Oakmere", "Pinecliff", "Quartzline", "Redcedar",
       "Silverbirch", "Tamarack", "Upland", "Vantage North", "Westbrook", "Yellowknife Arc"]
SUF = {"Mining": ["Resources Corp.", "Minerals Inc.", "Gold Corp.", "Metals Ltd."],
       "Technology": ["Technologies Inc.", "Software Corp.", "Labs Inc.", "Systems Ltd."],
       "Life Sciences": ["Therapeutics Inc.", "Biosciences Corp.", "Health Inc."],
       "Oil & Gas": ["Energy Ltd.", "Petroleum Corp."], "Clean Technology": ["Cleantech Inc.", "Power Corp."],
       "Real Estate": ["Properties Trust", "Developments Inc."], "Financial Services": ["Capital Corp.", "Financial Inc."],
       "Consumer Products": ["Brands Inc.", "Foods Ltd."], "Cannabis": ["Botanicals Inc."],
       "Industrials": ["Industries Ltd."]}
LAW = ["Sample Law LLP", "Demo & Partners LLP", "Placeholder Legal LLP", "Example Barristers LLP",
       "Fictional Counsel LLP", "Mock Law Group"]
ADV = ["Sample Securities Inc.", "Demo Capital Markets", "Example Wealth Partners",
       "Placeholder Advisory Corp.", "Fictional Underwriters Ltd."]
FIND = ["Sample Finder Co.", "Demo Introductions Ltd."]


def pick(weighted):
    items, weights = zip(*[(w[:-1] if len(w) > 2 else w[0], w[-1]) for w in weighted])
    return rng.choices(items, weights)[0]


def main(n_deals=2600):
    deals, sources, firms = [], [], []
    issuers = {}
    today = date(2026, 12, 4)
    start = date(2017, 1, 1)
    span = (today - start).days
    firm_id = 1000
    for i in range(n_deals):
        did = 50000 + i
        # more deals in recent years
        close = start + timedelta(days=int(span * rng.random() ** 0.8))
        sector, top = pick(SECTORS)
        province = pick(PROVINCES)
        key = (rng.choice(PRE), rng.choice(SUF[sector]))
        if key not in issuers:
            firm_id += 1
            issuers[key] = firm_id
        issuer = " ".join(key)
        toptype = rng.choices(list(TOPTYPES), [10, 30, 18, 30, 8, 4])[0]
        if sector == "Technology" and rng.random() < 0.5:
            toptype = 2
        size = round(rng.lognormvariate(14.4, 1.25), -3)
        fx = 1.0 if rng.random() < 0.9 else rng.choice([1.25, 1.33, 1.36, 1.38])
        exempt = rng.random() < 0.92
        equity = size if toptype != 16 else None
        debt = size if toptype == 16 else None

        # deliberate data-quality problems (~3%)
        roll = rng.random()
        if roll < 0.008:
            size_out = None
        else:
            size_out = size
        deals.append({
            "deal_id": did, "deal_title": f"{issuer} - {TOPTYPES[toptype].lower()}",
            "deal_close_date": close, "deal_size": size_out, "deal_exrate": fx,
            "deal_equity_amount": equity, "deal_debt_amount": debt,
            "deal_toptype": toptype, "deal_exempt": "Yes-I" if exempt else "NoneExm",
            "province": province, "asset_province": province if rng.random() < .8 else pick(PROVINCES),
            "sector": sector, "top_sector": top, "vertical": rng.choice(VERTICALS),
            "exchange": pick(EXCHANGES),
        })
        if exempt and not (0.008 <= roll < 0.016):  # some exempt deals miss sources
            parts = rng.choices([1, 2, 3], [60, 30, 10])[0]
            remaining = size
            for p in range(parts):
                amt = remaining if p == parts - 1 else round(remaining * rng.uniform(.3, .7), -3)
                remaining -= amt
                if 0.016 <= roll < 0.03 and p == 0:
                    amt = amt * 0.9  # breakdown does not add up
                jur = province if p == 0 or province == "United States" else pick(PROVINCES)
                sources.append({"deal_id": did, "amount": amt, "exempt_type_id": None,
                                "exemption": pick(EXEMPTIONS), "jurisdiction": jur})
        firms.append({"deal_id": did, "role_id": ISSUER_ROLE, "firm_id": issuers[key], "name": issuer})
        if rng.random() < .7:
            firms.append({"deal_id": did, "role_id": 4, "firm_id": 1, "name": rng.choice(LAW)})
        if toptype == 5 or rng.random() < .25:
            firms.append({"deal_id": did, "role_id": 5, "firm_id": 2, "name": rng.choice(ADV)})
        if rng.random() < .08:
            firms.append({"deal_id": did, "role_id": 17, "firm_id": 3, "name": rng.choice(FIND)})

    published, issues = assemble(deals, sources, firms, toptype_labels=TOPTYPES)
    write_outputs(published, issues, DEFAULT_OUT, sample=True, force=True)


if __name__ == "__main__":
    main()
