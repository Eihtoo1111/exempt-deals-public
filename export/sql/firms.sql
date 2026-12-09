-- Issuer (deal_firm_type = 1) plus the advisor roles allowed in PUBLIC_FIRM_ROLES.
-- Only the firm's legal name is exported: no phone, city or website.
SELECT
    df.deal_firm_deal_id AS deal_id,
    df.deal_firm_type    AS role_id,
    f.firm_id,
    f.firm_legal_name    AS name
FROM deal_firms_tbl df
JOIN deals_tbl d ON d.deal_id = df.deal_firm_deal_id
JOIN firms_tbl f ON f.firm_id = df.deal_firm_firm_id
WHERE d.deal_status = 'Closed'
  AND d.deal_close_date BETWEEN %(start)s AND %(end)s
  AND d.deal_toptype IN ({toptypes})
  AND df.deal_firm_type IN ({roles})
