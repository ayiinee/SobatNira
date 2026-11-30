# PR-05F5 reporting security

The PR-05F4 raw reporting issue is resolved in the local isolated profile. The PR-05F4 control returned two synthetic factory rows. With isolation active, the same restricted role returned zero before a valid signed user transaction. A signed owner transaction read its selected assigned factory. The same subject's attempt to select a foreign factory returned zero rows. The reporting login retained read-only grants and could not execute mutation or collector functions.

| Surface | Local result |
| --- | --- |
| Owner reporting and analytics | NestJS checks membership and passes the verified identity into the transaction. SQL scope matches the route's factory. Native owner queries and production reports remained available. |
| PDF and XLSX | Export snapshot computation used the scoped reporting login. The worker still queues and delivers private artifacts through its signed service context. Downloads required the original requester and factory. Foreign factory access returned 404. |
| AI execution dashboard | The existing GET-only list and timeline read through the reporting login. Chrome loaded 38 persisted executions and the server denied a non-owner and rejected another factory's execution reference. |
| Owner Assistant and Langflow | The linked WhatsApp owner is rechecked before the user assertion is signed. The local Langflow adapter retained the existing owner API scope. |
| Historical records | The tests read historical multi-grade batches. No automatic changes were made to stored production or export history. |

The design has no implicit all-factory reporting entitlement. An explicitly assigned multi-factory owner or administrator can select each assigned factory. A future global reporting capability would need an explicit entitlement and a separately verified policy.

[PR-05F4 control](.tmp/pr05f5/f4-control/security-results.json) · [Restricted login checks](.tmp/pr05f5/final/security-results.json) · [Native E2E results](.tmp/pr05f5/final/native-e2e-result.json) · [Chrome verification](.tmp/pr05f5/final/browser-verification.txt)
