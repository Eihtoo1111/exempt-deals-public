-- OPTIONAL, ask whoever runs the DB first. Your notes say some checks "took too long
-- and may have to KILL the process"; missing indexes on these join columns are the
-- usual cause. Check what exists before adding anything:
SHOW INDEX FROM deals_tbl;
SHOW INDEX FROM deal_fundingsource_tbl;
SHOW INDEX FROM deal_firms_tbl;

-- Add only the ones that are missing (each takes a while on a big table; run off-hours):
-- CREATE INDEX idx_deals_status_close ON deals_tbl (deal_status, deal_close_date);
-- CREATE INDEX idx_fsource_deal       ON deal_fundingsource_tbl (deal_fsource_deal_id);
-- CREATE INDEX idx_dealfirms_deal     ON deal_firms_tbl (deal_firm_deal_id);
