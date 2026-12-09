-- One row per publishable deal.
-- Parameters filled by export_public_data.py:
--   %(start)s / %(end)s  -> date window (the script runs one year at a time to keep queries fast)
--   {toptypes}           -> PUBLIC_TOPTYPES from the script config
-- LEFT JOINs on the reference tables so a missing sector/province never drops a deal.
SELECT
    d.deal_id,
    d.deal_title,
    d.deal_close_date,
    d.deal_size,
    d.deal_exrate,
    d.deal_equity_amount,
    d.deal_debt_amount,
    d.deal_toptype,
    d.deal_exempt,
    p.province_name   AS province,
    pa.province_name  AS asset_province,
    s.sector_name     AS sector,
    s.sector_topsector AS top_sector,
    v.vertical_name   AS vertical,
    ex.exchange_name  AS exchange          -- CHECK: column name guessed, see README
FROM deals_tbl d
LEFT JOIN ref_province_tbl p   ON p.province_id   = d.deal_province
LEFT JOIN ref_province_tbl pa  ON pa.province_id  = d.deal_primary_asset
LEFT JOIN ref_sector_tbl   s   ON s.sector_id     = d.deal_sector
LEFT JOIN ref_vertical_tbl v   ON v.vertical_id   = d.deal_vertical
LEFT JOIN ref_exchange     ex  ON ex.exchange_id  = d.deal_exchange
WHERE d.deal_status = 'Closed'
  AND d.deal_close_date BETWEEN %(start)s AND %(end)s
  AND d.deal_toptype IN ({toptypes})
