-- Exemption / jurisdiction breakdown for the same deals as deals.sql.
SELECT
    fs.deal_fsource_deal_id   AS deal_id,
    fs.deal_fsource_amount    AS amount,
    fs.deal_fsource_exempttype AS exempt_type_id,
    et.exempt_tye_fullname    AS exemption,     -- (sic) column is spelled "tye" in the schema
    j.province_name           AS jurisdiction
FROM deal_fundingsource_tbl fs
JOIN deals_tbl d                 ON d.deal_id = fs.deal_fsource_deal_id
LEFT JOIN ref_exempt_type_tbl et ON et.exempt_type_id = fs.deal_fsource_exempttype
LEFT JOIN ref_province_tbl j     ON j.province_id = fs.deal_fsource_jurisdiction
WHERE d.deal_status = 'Closed'
  AND d.deal_close_date BETWEEN %(start)s AND %(end)s
  AND d.deal_toptype IN ({toptypes})
