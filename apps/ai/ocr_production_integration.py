"""PR-03D production layout with the fixed PR-03F atlas and exact-raster cache."""

from importlib.metadata import version
from math import isfinite

from PIL import ImageOps

from ocr_adaptive_research import PageCache, run_crops
from ocr_image_quality import assess
from ocr_kloter_research import identity_proposals
from ocr_lab_images import bounds
from ocr_layout_first import detect, output_geometry, structure
from ocr_parser import Token, extract


def page_preprocessing(preprocess):
    return ("pillow-autocontrast-cutoff1-v1" if preprocess else "rgb-source-v1", version("Pillow"))


class PaddleRaster:
    def cache_identity(self):
        from ocr_service import paddle_runtime
        return paddle_runtime()[1]

    def run(self, raster):
        from ocr_service import paddle_results

        detections, words = [], []
        for result in paddle_results(raster):
            detections.extend(polygon.tolist() for polygon in result["dt_polys"])
            for text, score, polygon in zip(result["rec_texts"], result["rec_scores"], result["rec_polys"], strict=True):
                if text.strip() and isfinite(score) and 0 <= score <= 1:
                    words.append((text, float(score), polygon.tolist()))
        return detections, words, {}


RASTER_READER = PaddleRaster()
PAGE_CACHE = PageCache(RASTER_READER)


def apply_sticky_identity(layout, note, asset):
    for proposal, block in zip(identity_proposals(layout, asset), note["cane_blocks"], strict=True):
        if proposal["identity_status"] != "PAIR_FOR_BACKEND_REVIEW":
            continue
        label = block["cane_label"]
        candidates = proposal["candidates"]
        supplier, vehicle = (candidates[key][0] for key in ("supplier_name", "vehicle_number"))
        label_value = supplier["value"] + " / " + vehicle["value"]
        if label["status"] == "READ" or not label["raw_value"]:
            continue
        label.update(status="READ", normalized_value=label_value,
                     evidence=supplier["evidence"] + vehicle["evidence"])
        note["issues"] = [issue for issue in note["issues"]
                          if issue.get("field_path") != f"cane_blocks.{proposal['group']}.cane_label"]


def readable_blocks(note):
    return {block["cane_label"]["normalized_value"]: block for block in note["cane_blocks"]
            if block["cane_label"]["status"] == "READ" and block["cane_label"]["normalized_value"]}


def readable_rows(block):
    return sum(row["pan_number"]["status"] == "READ" and any(
        field["status"] == "READ" for field in (row["output"]["grade"], row["output"]["hasil_kg"],
                                               row["cooking"]["jam_turun"]))
        for row in block["batches"])


def read_layout_note(image, preprocess, *, asset, schema_version, template_version, hint, factory, cache, captured_on=None,
                     reader=RASTER_READER, page_cache=PAGE_CACHE):
    from ocr_service import enlarged

    raster = enlarged(ImageOps.autocontrast(image, cutoff=1) if preprocess else image)
    if cache:
        raw, hit = page_cache.run(raster, scope=factory,
                                  identity=(reader.cache_identity(), page_preprocessing(preprocess)))
    else:
        raw, hit = reader.run(raster), False
    tokens = [Token(text, confidence, box) for text, confidence, polygon in raw[1]
              if (box := bounds(polygon, raster.size))]
    note = extract(tokens, asset, schema_version, template_version, image, hint, captured_on)
    metadata = {"layout_parser": "legacy", "exact_raster_cache_hit": hit, "page_token_count": len(tokens)}
    if note and "slot" in next(iter(note.get("cane_blocks", [])), {}):
        return tokens, note, {**metadata, "layout_parser": "page"}
    if hint not in (None, "PRODUCTION_NOTE") or (note or {}).get("document_type") not in (None, "PRODUCTION_NOTE"):
        return tokens, note, metadata

    layout = detect(image, tokens)
    required = {"pan_number", "hasil_kg"}
    if (not layout.groups or not required.issubset(column.key for column in layout.columns) or
            required.intersection(layout.diagnostics["ambiguous_headers"])):
        return tokens, note, metadata
    if hint is None and note is None:
        # A new photo has no type hint. Accept layout-first identification only
        # when there is strong physical production-table evidence.
        grade = next((column for column in layout.columns if column.key == "grade"), None)
        if (not layout.frame.applied or not grade or not grade.ruled or
                "grade" in layout.diagnostics["ambiguous_headers"] or sum(row.ruled for row in layout.rows) < 2):
            return tokens, note, metadata

    legacy_blocks = readable_blocks(note) if note and note["document_type"] == "PRODUCTION_NOTE" else {}
    if len(legacy_blocks) > len(layout.groups):
        metadata["layout_fallback"] = "READABLE_BLOCKS_WOULD_BE_LOST"
        return tokens, note, metadata
    if legacy_blocks:
        candidate = structure(layout, asset)
        apply_sticky_identity(layout, candidate, asset)
        candidate_blocks = readable_blocks(candidate)
        if not legacy_blocks.keys() <= candidate_blocks.keys():
            metadata["layout_fallback"] = "READABLE_BLOCK_LABEL_WOULD_BE_LOST"
            return tokens, note, metadata
        if any(readable_rows(block) > len(candidate_blocks[label]["batches"])
               for label, block in legacy_blocks.items()):
            metadata["layout_fallback"] = "READABLE_ROWS_WOULD_BE_LOST"
            return tokens, note, metadata

    # The single worker's deadline covers the page and all crops. The atlas
    # uses PR-03D scheduling and PR-03F pixel-identical raster reuse.
    refined = run_crops(layout, reader, asset, assess(image), "fixed-reuse")
    note = structure(layout, asset)
    apply_sticky_identity(layout, note, asset)
    note.update(schema_version=schema_version, template_version=template_version)
    metadata.update(layout_parser="layout-first", crop_policy=refined["policy"],
                    row_output_geometry=output_geometry(layout))
    for stage in refined["stages"]:
        for item in stage["raw_atlas_ocr"]:
            if item["cell"] is not None:
                tokens.append(Token(item["text"], item["confidence"], tuple(item["source_bbox"])))
    return tokens, note, metadata
