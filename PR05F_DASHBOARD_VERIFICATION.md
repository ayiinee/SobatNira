# PR-05F dashboard verification

**PASS** for the isolated PR-05D2 capability view. The existing FastAPI process, loopback access rules, private annotation workspace and stylesheet are reused. Production Flutter and its routes were left untouched.

## User path

Create a new synthetic PR-05D2 workspace outside Git with the existing demo builder. Start the local lab with a reviewed matrix:

```powershell
python apps/ai/pr05d2_demo.py '<new-private-synthetic-directory>'
python apps/ai/pr05d2_web.py --workspace '<new-private-synthetic-directory>' --reviewer synthetic-pr05f --port 8765 --capability-matrix PR05F_CAPABILITY_MATRIX.json
```

From the lab's existing overview, select **Kapabilitas AI**. The view lists capability and provider state, execution reference, input/output summary, evidence identifiers, validation and human review status, and optional confidence, error and duration. Unavailable capability-level confidence remains unset. The view presents a report snapshot and does not start or monitor live agents.

## Verification

- Chrome opened the existing overview with one synthetic document and two revisions. The **Kapabilitas AI** link opened the new route and rendered 27 records.
- The selector exposed PASS, FAIL, BLOCKED, NOT_RUN and NOT_IMPLEMENTED. Chrome counted 20, 2, 1, 2 and 2 cards respectively. Filtering FAIL reduced the display to the two reproduced contract findings.
- At 390 × 844 the filtered page showed two cards, no horizontal overflow and zero image elements.
- ASGI tests verified a GET-only matrix endpoint, host rejection, response `no-store`, optional confidence, strict payload fields, rejection of private URI patterns and duplicate-ID validation. A lab started without a matrix returns 404 on the evidence route and the page shows NOT_RUN.
- Matrix entries are reviewed synthetic metadata. Evidence references are opaque names. The capability route omits source images, provider keys, credentials, raw notes and database URLs. Public deployment and connected Flutter browser smoke were outside this run.

[Desktop filtered screenshot](.tmp/pr05f/capabilities-fail.png) · [Mobile screenshot](.tmp/pr05f/capabilities-mobile.png) · [Browser snapshot](.tmp/pr05f/browser-capability.log) · [Filter verification](.tmp/pr05f/browser-statuses.log) · [ASGI tests](apps/ai/test_pr05f_capability_view.py)
