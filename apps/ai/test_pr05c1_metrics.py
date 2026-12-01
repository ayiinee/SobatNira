import importlib.util
import unittest

if importlib.util.find_spec("numpy") is None or importlib.util.find_spec("cv2") is None:
    raise unittest.SkipTest("Lab tests need the OCR extra: uv run --locked --extra paddle")

from dataclasses import replace
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np
from PIL import Image, ImageDraw

from ocr_cell_recognition import Cell, crop_atlas, map_tile
from ocr_image_quality import assess
from ocr_lab_images import IDENTITY, bounds, point
from ocr_parser import Token
from ocr_table_geometry import Frame
from pr05c_lab import benchmark, project_ocr, recipe, region_color
from pr05c_metrics import bbox_detection, evidence_in, iou, number, score_run
from pr05c1_fixtures import CONDITIONS, generate
from pr05b_dataset import read


GRADE = (.40,.12,.10,.06)
HASIL = (.60,.12,.12,.06)
ROW = (.25,.1,.60,.10)
BLOCK = (.25,.1,.60,.22)


def field(text, value, box, asset="photo"):
    return {"status":"READ","normalized_value":value,"evidence":[Token(text,.99,box).evidence(asset)]}


def row(idx=0, box=ROW, block=0, fields=None):
    return {"source_bbox":box,"hasil_anchor":HASIL,"block_index":block,
            "row_reference":f"ROW-{idx+1}","fields":fields or {}}


def case():
    listed = [{"row_id":"r1","block_id":"b1","source_bbox":ROW}]
    reference = {"rows":listed,"row_regions":listed,"blocks":[{"block_id":"b1","source_bbox":BLOCK}],
                 "fields":[{"row_id":"r1","field":"grade","raw_transcription":"AP","normalized_value":"AP","source_bbox":GRADE},
                           {"row_id":"r1","field":"hasil_kg","raw_transcription":"25","normalized_value":25,"source_bbox":HASIL}]}
    guesses = {"rows":[row(fields={"grade":field("AP","AP",GRADE),"hasil_kg":field("25",25,HASIL)})],
               "blocks":[{"source_bbox":BLOCK,"block_reference":"BLOCK-1"}],"stickies":[],"header":{}}
    return reference, guesses


class MetricTests(unittest.TestCase):
    def test_raw_and_structured_numeric_and_same_row_pair(self):
        reference, guesses = case()
        raw = [Token("AP",.9,GRADE),Token("25,0",.9,HASIL)]
        result = score_run(reference,raw,guesses,"photo")
        self.assertEqual(result["raw"]["exact"]["correct"],1)
        self.assertEqual(result["raw_numeric_exact"]["accuracy"],1)
        self.assertEqual(result["structured_numeric_exact"]["accuracy"],1)
        self.assertEqual(result["raw"]["cer"],.5)
        self.assertEqual(result["raw"]["wer"],.5)
        self.assertEqual(result["grade_hasil_pairing"]["accuracy"],1)
        self.assertEqual(result["fields"]["hasil_kg"]["accuracy"],1)
        self.assertEqual(result["row_to_block_association"]["accuracy"],1)
        self.assertEqual(result["matched_reference_ids"]["r1"],{"row_reference":"ROW-1","block_reference":"BLOCK-1"})
        self.assertEqual(result["matched_block_references"]["b1"],"BLOCK-1")
        self.assertEqual(number("25,0"),number(25))
        self.assertIsNone(number("25 kg"))
        self.assertIsNone(number(True))

    def test_high_raw_recognition_with_no_parser_rows(self):
        reference, _ = case()
        raw = [Token("AP",.9,GRADE),Token("25",.9,HASIL)]
        result = score_run(reference,raw,{"rows":[],"blocks":[],"stickies":[],"header":{}},"photo")
        self.assertEqual(result["raw"]["exact"]["accuracy"],1)
        self.assertEqual(result["fields"]["hasil_kg"]["accuracy"],0)
        self.assertEqual(result["grade_hasil_pairing"]["accuracy"],0)
        self.assertEqual(result["row_detection"]["recall"],0)
        self.assertEqual(result["block_detection"]["f1"],0)

    def test_wrong_asset_space_evidence_and_incorrect_row_do_not_score(self):
        reference, guesses = case()
        output = guesses["rows"][0]["fields"]
        output["grade"] = field("AP","AP",GRADE,"from-other")
        output["hasil_kg"] = field("25",25,(.6,.32,.12,.06))
        scores = score_run(reference,[],guesses,"photo")
        self.assertEqual(scores["grade_hasil_pairing"]["correct"],0)
        self.assertEqual(scores["fields"]["grade"]["aligned"],0)
        self.assertEqual(scores["fields"]["hasil_kg"]["aligned"],0)
        good = Token("AP",.9,GRADE).evidence("photo")
        self.assertFalse(evidence_in({**good,"coordinate_space":"DERIVED"},GRADE,"photo"))
        self.assertFalse(evidence_in({**good,"bbox":[.4,.1,np.nan,.1]},GRADE,"photo"))

    def test_block_region_and_pairwise_membership_can_disagree(self):
        reference, guesses = case()
        lower = (.25,.21,.60,.10)
        reference["row_regions"].append({"row_id":"r2","block_id":"b1","source_bbox":lower})
        guesses["rows"].append(row(1,lower))
        guesses["blocks"][0]["source_bbox"] = (.25,.1,.60,.08)
        result = score_run(reference,[],guesses,"photo")
        self.assertEqual(result["row_pair_membership"]["f1"],1)
        self.assertEqual(result["row_detection"]["f1"],1)
        self.assertEqual(result["block_detection"]["f1"],0)
        self.assertEqual(result["row_to_block_association"]["accuracy"],0)

    def test_sticky_bbox_and_color_classification_are_independent(self):
        reference, guesses = case()
        a,b = (.10,.11,.1,.08),(.10,.22,.1,.08)
        reference["sticky_notes"] = [{"source_bbox":a},{"source_bbox":b}]
        reference["color_regions"] = [{"source_bbox":a,"color":"YELLOW"},{"source_bbox":b,"color":"GREEN"}]
        guesses["stickies"] = [{"source_bbox":a,"color":"GREEN"}]
        result = score_run(reference,[],guesses,"photo")
        self.assertEqual(result["sticky_note_detection"]["precision"],1)
        self.assertEqual(result["sticky_note_detection"]["recall"],.5)
        self.assertEqual(result["sticky_boundary_accuracy"]["mean_iou"],1)
        self.assertEqual(result["color_classification"]["accuracy"],0)
        self.assertEqual(result["color_classification_end_to_end"]["reference"],2)
        self.assertEqual(result["color_region_detection"]["f1"],2/3)

    def test_missing_references_and_known_empty_set(self):
        _, guesses = case()
        result = score_run({},[],guesses,"photo")
        self.assertEqual(result["row_detection"]["status"],"NOT_EVALUABLE")
        self.assertIsNone(result["block_detection"]["f1"])
        self.assertEqual(result["fields"]["grade"]["status"],"NOT_EVALUABLE")
        self.assertEqual(result["raw"]["exact"]["status"],"NOT_EVALUABLE")
        self.assertEqual(result["sticky_note_detection"]["predictions"],0)
        empty,_ = bbox_detection([],[])
        self.assertEqual(empty["reference"],0)
        self.assertIsNone(empty["f1"])

    def test_detection_is_one_to_one_and_preserves_counts(self):
        guesses = [{"source_bbox":ROW},{"source_bbox":ROW},{"source_bbox":None}]
        detection, match = bbox_detection([{"source_bbox":ROW}],guesses)
        self.assertEqual((detection["tp"],detection["fp"],detection["fn"]),(1,2,0))
        self.assertEqual(len(match),1)
        self.assertEqual(detection["precision"],1/3)
        self.assertEqual(iou((0,0,.5,1),(.25,0,.5,1)),1/3)

    def test_token_cannot_count_for_two_overlapping_reference_cells(self):
        reference, guesses = case()
        reference["fields"][0]["source_bbox"] = HASIL
        result = score_run(reference,[Token("25",.9,HASIL)],guesses,"photo")
        self.assertEqual(result["raw"]["tokens_with_multiple_cell_candidates"],1)
        self.assertEqual(result["raw"]["exact"]["correct"],0)


class Reader:
    def __init__(self):
        self.calls = 0

    def cache_identity(self):
        return ("fixture",)

    def run(self, raster):
        self.calls += 1
        return [], [], {}


class EvidenceAndRunnerTests(unittest.TestCase):
    def test_skip_recipes_never_infer_and_cache_hit_is_not_inference(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            path = root/"white.png"
            Image.new("RGB",(150,110),"white").save(path)
            content = path.read_bytes()
            asset = {"path":path,"image_id":"photo","physical_document_id":"sheet","document_type":"PRODUCTION_NOTE",
                     "data_scope":"SYNTHETIC","format":"PNG","asset_sha256":sha256(content).hexdigest()}
            worker = Reader()
            report = benchmark(asset,root/"run",{},("rgb","deskew","grayscale","rgb"),cache=True,
                               use_crops=False,reader=worker)
            control, deskew, gray, repeat = report["variants"]
            self.assertEqual(worker.calls,1)
            self.assertEqual([item["transform_status"] for item in (deskew,gray)],["SKIPPED","SKIPPED"])
            self.assertEqual(deskew["page_status"],"NOT_RUN")
            self.assertEqual(repeat["page_status"],"CACHE_REPLAY")
            self.assertEqual(repeat["page_inference_calls"],0)
            self.assertIsNone(repeat["crop_inference_ms"])
            self.assertEqual(control["derived_sha256"],repeat["derived_sha256"])
            self.assertEqual(path.read_bytes(),content)

    def test_atlas_roundtrip_and_source_coordinates(self):
        image = Image.new("RGB",(200,120),"white")
        frame = Frame(image,IDENTITY,IDENTITY,None,None,True,"synthetic",(),(),0)
        cell = Cell("hasil_kg",0,(.4,.3,.7,.6),True)
        atlas, tiles = crop_atlas(frame,[cell],"rgb-crop")
        self.assertIsNotNone(atlas)
        _, (x,y,w,h), (l,t,r,b) = tiles[0]
        polygon = [(x+2,y+2),(w-2,y+2),(w-2,h-2),(x+2,h-2)]
        assigned, local, _ = map_tile(polygon,tiles)
        self.assertEqual(assigned,cell)
        source = bounds([point(frame.to_source,*p) for p in local],image.size)
        self.assertTrue(evidence_in(Token("25",.9,source).evidence("photo"),(l/200,t/120,(r-l)/200,(b-t)/120),"photo"))

    def test_geometric_recipes_project_through_actual_inverse_matrices(self):
        image = Image.new("RGB",(240,160),"white")
        quality = replace(assess(image),tilt_deg=7,perspective_score=.18,
                          page_quad=((25,22),(208,12),(215,138),(14,151)))
        expected = (42/240,31/160,28/240,13/160)
        for method in ("deskew","perspective"):
            variant = recipe(image,method,quality)
            self.assertTrue(variant.applied)
            polygon = [point(np.linalg.inv(variant.to_source),*xy) for xy in ((42,31),(70,31),(70,44),(42,44))]
            token, = project_ocr([("25",.9,polygon)],variant.to_source,image.size)
            np.testing.assert_allclose(token.bbox,expected,atol=1e-12)

    def test_color_reads_from_source_rgb_and_not_gray_raster(self):
        image = Image.new("RGB",(100,100),"white")
        draw = ImageDraw.Draw(image)
        draw.rectangle((10,10,28,32),fill=(249,215,101))
        draw.rectangle((45,10,63,32),fill=(116,215,159))
        self.assertEqual(region_color(image,(.10,.10,.18,.22)),"YELLOW")
        self.assertEqual(region_color(image,(.45,.10,.18,.22)),"GREEN")
        self.assertIsNone(region_color(image.convert("L").convert("RGB"),(.10,.10,.18,.22)))

    def test_matrix_reproducible_and_single_document_split(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            first, second = generate(root/"first"), generate(root/"second")
            self.assertEqual(len(CONDITIONS),17)
            self.assertEqual(len(list(first.glob("*.json"))),17)
            for name in CONDITIONS:
                a,b = (read(folder/f"{name}.json") for folder in (first,second))
                self.assertEqual(a,b)
                self.assertEqual(a["data_scope"],"SYNTHETIC")
                self.assertEqual(a["physical_document_id"],"synthetic-pr05c1-sheet")
                self.assertEqual(a["split"],"synthetic_robustness")
                self.assertEqual(a["asset_sha256"],sha256((first/a["path"]).read_bytes()).hexdigest())
            cropped = read(first/"partial_crop.json")["reference"]
            self.assertEqual(len(cropped["rows"]),3)
            self.assertNotIn("blocks",cropped)


if __name__ == "__main__":
    unittest.main()

