# PR-05F performance report

Measured on the local Windows fixture host, Node 24.14.1, Python 3.13.18 and PostgreSQL 17.12. Measurements characterize this run. They are not a comparison with prior PRs or a population-level estimate.

| Surface | Samples | Median ms | Min–max ms | Boundary |
| --- | ---: | ---: | ---: | --- |
| NestJS HTTP | 63 | 7.476 | 1.363–194.474 | Loopback fetch to response headers across mixed routes. |
| Bridge command orchestration | 6 | 13.888 | 4.578–30.541 | Quoted/state-changing mock transport commands, including deterministic rejection paths. |
| OCR worker | 2 | 87.304 | 27.038–147.571 | Claim + loopback extraction + persistence. Includes one stub 503 and one successful concurrent-claim round. |
| OpenRouter adapter | 10 | 0.318 | 0.135–1.503 | In-process request stub. Each sample traversed primary 429 and a valid fallback. |
| Gemini adapter | 10 | 0.322 | 0.301–0.359 | Two warmups excluded. Local image crop and response parse with HTTP stub. |
| Native PaddleOCR smoke | 1 | 22,877.759 | 22,877.759 | Command wall time including import, process spawn, cached models and one generated image. |

The draft safety Node process recorded peak RSS **278,072 KiB** (about 271.6 MiB). This excludes PostgreSQL, browser, and the separate native Python process. No provider network latency was measured.

- OCR retried one failure, retained one job, and completed on attempt two. The harness proved the retry was delayed before manually advancing eligibility, so the worker timings exclude waiting for backoff.
- Raster cache sequence was miss, hit, hit, miss under exact/re-encoded/revised synthetic inputs. The inference reader executed twice, with fresh storage identity for each response. Model, factory and preprocessing invalidation passed. Cache-path wall time was outside this run.
- Catalog caching tests asserted miss/hit, TTL, scope isolation and SQL fallback with a Redis double. The timings for mixed HTTP requests are not attributed to cache status.
- Sample counts are too small and workloads too mixed to report p95/p99, queue throughput, a production SLA or memory improvement.

[Timing harness](tools/pr05f/run-draft-safety.cjs) · [Gemini profiler](tools/pr05f/profile-gemini.py) · [Raw guarded synthetic results](.tmp/pr05f/draft-safety-result.json) · [Gemini observations](.tmp/pr05f/gemini-profile.json)
