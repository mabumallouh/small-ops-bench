# Small Ops Bench

Three free tools for a small business's month-end spreadsheet review. Each accepts pasted or uploaded CSV **locally in the browser** and exports a review CSV and optional totals-only JSON. The app has no analytics, accounts, browser persistence, or file-upload endpoint.

- **Seat Sweep** estimates the upper-bound savings from unassigned paid seats and flags inconsistent counts.
- **Retainer Margin** ranks projects by price gap, based on loaded labor and other direct cost.
- **Recurring Charge Drift** looks for price increases between adjacent billing months, and calls out cases it can't compare.

Open the [live site](https://mabumallouh.github.io/small-ops-bench/), pick a tool, load an example or supply your own CSV, and click **Analyze**. Example data are fictional. Download a template for the supported columns; export your results before switching tools. Use consistent monthly USD inputs. Calculations identify review candidates, not verified savings or accounting entries.

## Local development

Run `python -m http.server 8765 --bind 127.0.0.1 --directory docs` from this folder, then open `http://127.0.0.1:8765/`. No package install is required. `node --test bench.test.mjs` runs the calculations and CSV checks.

The live GitHub Pages site serves `docs` from `main`. Changes to the browser app are published from that directory.
