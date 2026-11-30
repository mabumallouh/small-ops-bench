# Small Ops Bench

Free, focused tools for small-business work. Files are processed **locally in the browser**. The site has no analytics, accounts, or file-upload endpoint.

| Tool | Use it to |
| --- | --- |
| [Stripe Payout Tie-Out](https://mabumallouh.github.io/small-ops-bench/payout-tie-out/) | Compare Stripe payout data and bank deposits. |
| [Vendor Renewal Calendar](https://mabumallouh.github.io/small-ops-bench/renewal-calendar/) | Turn a vendor expiry register into a review queue and importable calendar. |
| [Print Sheet Fit](https://mabumallouh.github.io/small-ops-bench/print-sheet-fit/) | Compare grid layouts and estimate finished pieces per sheet. |

- **Seat Sweep** estimates the upper-bound savings from unassigned paid seats and flags inconsistent counts.
- **Retainer Margin** ranks projects by price gap, based on loaded labor and other direct cost.
- **Recurring Charge Drift** looks for price increases between adjacent billing months, and calls out cases it can't compare.

The original [monthly cost checks](https://mabumallouh.github.io/small-ops-bench/finance/) still accept local CSV and can export a review CSV and totals-only JSON. Use consistent monthly USD inputs. Calculations identify review candidates, not verified savings or accounting entries.

## Local development

Run `python -m http.server 8765 --bind 127.0.0.1 --directory docs` from this folder, then open `http://127.0.0.1:8765/`. No package install is required. Run `node --test` for automated calculations and `python checks/site_health.py --local` for the public page and asset checks.

The live GitHub Pages site serves `docs` from `main`. The **Toolbench checks** workflow runs tests on changes and checks production once a day. It can also be started manually. `python checks/site_health.py` checks the same live URLs from your computer.
