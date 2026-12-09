#!/usr/bin/env bash
# Export fresh data from the DB, then upload the site to Cloudflare Pages.
# Needs: export/.env (DB login), and CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID
# in the environment (token scope: "Cloudflare Pages: Edit" only).
set -euo pipefail
cd "$(dirname "$0")"
python3 export/export_public_data.py
npx --yes wrangler pages deploy site --project-name "${CF_PAGES_PROJECT:-exempt-deals}" --branch main
