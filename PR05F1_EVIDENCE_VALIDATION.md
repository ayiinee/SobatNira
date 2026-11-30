# PR-05F1 same-row evidence validation

FastAPI's layout-first path emits optional `processing.row_output_geometry`. It is aligned with `extraction.cane_blocks[block].batches[row]`. A non-null entry contains `coordinate_space` and convex four-point `grade` and `hasil_kg` cells. Corner order is top left, top right, bottom right, bottom left in the rectified table frame, mapped back to the original raster. Both row rules must be visibly supported across both output columns. Extrapolated rules, missing columns, unresolved boundaries and out-of-source corners leave geometry unavailable.

NestJS validates OCR request, document, submission, revision and asset IDs against the claimed job. It checks that the processing SHA-256 matches the stored source hash. It independently checks that both cell polygons share physical top and bottom edges and occupy distinct columns. Every corner of every selected evidence box must lie strictly inside its assigned cell in `ORIGINAL_IMAGE_NORMALIZED` and must have a unique cell assignment. Boundary touches, foreign assets and non-original coordinates cannot clear the gate. The source SHA-256, OCR capture revision and asset ID are retained as server-written photo verification, and the raw attempt preserves the original polygons and evidence.

### Clarification and legacy data

- A valued, missing, disputed or ambiguous pair without sufficient proof produces `OUTPUT_ROW_VERIFICATION_REQUIRED`. The existing operator workflow names the block and physical row, even when the wajan repeats. Human verification requires both fields on the current photo. Reviewer edits also use this gate and existing identity and audit checks.
- Progressive photos can preserve earlier raw or normalized values as draft context. Carried output qualifies for approval only with current-photo proof or explicit confirmation of both values against that photo. Earlier attempts, hashes, boxes, IDs and approved historical revisions remain readable.
- Entirely unfilled cooking rows have no output pair to review. The existing milling review can proceed with such rows. The batch API still requires one grade and a positive result to create a production batch.
- The layout-first pipeline was tested using perspective, deskew and rotated coordinates. Machine proof depends on recognizing both output columns and both physical rules. Strongly rotated, clipped, legacy-parser, or poorly ruled photos may require a retake or human confirmation.
- OCR alternatives remain attached to the field through correction. The selected grade uses the existing official API code format. Human edits preserve the prior OCR boxes and mark the pair as human-confirmed so the edit is not represented as fresh OCR evidence.

[NestJS evidence gate](apps/api/src/documents/output-evidence.ts) · [PaddleOCR geometry](apps/ai/ocr_layout_first.py) · [OCR alternatives](apps/ai/ocr_cell_recognition.py) · [Regression tests](apps/api/test/output-evidence.test.cjs)
