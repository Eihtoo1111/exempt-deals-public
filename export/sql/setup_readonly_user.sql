-- Run ONCE as a DB admin. Creates a login that can only READ the tables the export needs.
-- Replace your_db_name, and set a long random password (store it only in export/.env).
-- 'localhost' means the export must run on the DB server itself (best). If it runs on
-- another internal machine, replace 'localhost' with that machine's private IP.

CREATE USER 'public_export'@'localhost' IDENTIFIED BY 'CHANGE_ME_long_random_password';

GRANT SELECT ON your_db_name.deals_tbl              TO 'public_export'@'localhost';
GRANT SELECT ON your_db_name.deal_fundingsource_tbl TO 'public_export'@'localhost';
GRANT SELECT ON your_db_name.deal_firms_tbl         TO 'public_export'@'localhost';
GRANT SELECT ON your_db_name.firms_tbl              TO 'public_export'@'localhost';
GRANT SELECT ON your_db_name.ref_province_tbl       TO 'public_export'@'localhost';
GRANT SELECT ON your_db_name.ref_sector_tbl         TO 'public_export'@'localhost';
GRANT SELECT ON your_db_name.ref_vertical_tbl       TO 'public_export'@'localhost';
GRANT SELECT ON your_db_name.ref_exchange           TO 'public_export'@'localhost';
GRANT SELECT ON your_db_name.ref_exempt_type_tbl    TO 'public_export'@'localhost';

-- Check: this should list only SELECT grants.
SHOW GRANTS FOR 'public_export'@'localhost';
