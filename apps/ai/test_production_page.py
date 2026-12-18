from datetime import date
import json
from pathlib import Path
import unittest

from PIL import Image, ImageDraw

from ocr_parser import Token, extract, normalized
from ocr_production_page import complete_date, has_ink, isi_parts, match_columns
from ocr_service import SCHEMAS
from render_notes import PAGES, production_page
from synthetic_notes import font

TOKENS = {name: [Token(text, confidence, tuple(box)) for text, confidence, box in page] for name, page in json.loads(
    (Path(__file__).parent / "fixtures" / "production-page-tokens.json").read_text(encoding="utf-8")).items()}


def rule_count(image, left, right):
    """Horizontal lines that cross the whole span, counted as one per group of neighbouring rows."""
    gray = image.convert("L")
    dark = [all(gray.getpixel((x, y)) < 120 for x in range(left, right, 7)) for y in range(gray.height)]
    return sum(now and not before for before, now in zip([False, *dark], dark))


class SyntheticPage(unittest.TestCase):
    def test_page_has_the_printed_frame(self):
        image = production_page(PAGES["page_2300"])
        self.assertEqual(image.size, (1240, 1860))
        # Top border, header, then six sections.
        self.assertEqual(rule_count(image, 190, 590), 8)


class ReadPage(unittest.TestCase):
    def page(self, name, tokens=None, image=None, captured_on=date(2026, 9, 26)):
        note = extract(tokens or TOKENS[name], "asset", "1.0.0", "1.0.0", image or production_page(PAGES[name]),
                       captured_on=captured_on)
        if note:
            SCHEMAS["production-note"].validate(note)
        return note

    def test_pages_keep_one_block_per_sticker(self):
        first, second = self.page("page_2200"), self.page("page_2300")
        self.assertEqual([b["slot"] for b in first["cane_blocks"]], [1])
        self.assertEqual([b["slot"] for b in second["cane_blocks"]], [1, 2, 3])
        sticker = first["cane_blocks"][0]["sticker"]
        self.assertEqual({k: v["normalized_value"] for k, v in sticker.items()},
                         {"receipt_date": "2026-09-26", "supplier_name": "Kebun Makmur", "brix": 18.5,
                          "cane_type": "BL", "net_weight_kg": 9500})
        self.assertEqual([[b["sticker"][key]["normalized_value"] for key in ("receipt_date", "supplier_name", "net_weight_kg")]
                          for b in second["cane_blocks"][1:]],
                         [["2026-09-26", "Kebun Rejo", 8640], ["2026-09-25", "Kebun Makmur", 7300]])
        self.assertEqual({b["cane_label"]["status"] for b in second["cane_blocks"]}, {"AMBIGUOUS"})

    def test_rows_and_section_cells(self):
        note = self.page("page_2300")
        rejo, late = note["cane_blocks"][1:]
        self.assertEqual({k: v["normalized_value"] for k, v in rejo["section"].items()},
                         {"production_date": "2026-09-26", "shift": "MALAM", "chef": "RUDI"})
        self.assertEqual({k: v["normalized_value"] for k, v in note["header"].items()},
                         {"production_date": "2026-09-26", "shift": "PAGI", "chef": "TONO"})
        self.assertEqual([row["slot"] for row in note["cane_blocks"][0]["batches"]], [1, 2, 3, 4])
        row = rejo["batches"][0]
        values = {k: v["normalized_value"] for k, v in {**row["cooking"], **row["output"], "pan": row["pan_number"]}.items()}
        self.assertEqual(values, {"pan": "2", "isi_kg": 115, "isi_previous_kg": 45, "gamping": "1 1/2", "jam_turun": "22:20",
                                  "tambah_kg": 14, "grade": "AP", "hasil_kg": 231})
        self.assertEqual(late["batches"][0]["output"]["grade"]["status"], "BLANK")

    def test_unfilled_result_is_not_an_unreadable_one(self):
        page = {"sections": [{**PAGES["page_2200"]["sections"][0]}]}
        rows = page["sections"][0]["rows"]
        page["sections"][0]["rows"] = [*rows[:3], {**rows[3], "grade": "", "hasil": ""}]
        tokens = [t for t in TOKENS["page_2200"] if t.text != "243" and not (t.text == "BP" and t.bbox[1] > .18)]
        output = self.page("page_2200", tokens, production_page(page))["cane_blocks"][0]["batches"][3]["output"]
        self.assertEqual((output["hasil_kg"]["status"], output["grade"]["status"]), ("NOT_YET_FILLED", "BLANK"))
        # The same missing token over visible ink stays unreadable.
        output = self.page("page_2200", tokens)["cane_blocks"][0]["batches"][3]["output"]
        self.assertEqual((output["hasil_kg"]["status"], output["grade"]["status"]), ("ILLEGIBLE", "ILLEGIBLE"))

    def test_a_leaning_rule_is_not_writing(self):
        cell = Image.new("RGB", (60, 50), "white")
        ImageDraw.Draw(cell).line((40, 0, 44, 50), fill="black", width=3)
        self.assertFalse(has_ink(cell, (0, 0, 1, 1)))
        ImageDraw.Draw(cell).text((18, 12), "AP", fill="black", font=font(20))
        self.assertTrue(has_ink(cell, (0, 0, 1, 1)))

    def test_misread_and_missing_headers(self):
        wrong = {"GAMPING": "CAUPIG", "ISI": "I5I", "TAMBAH": "TAIMBA"}
        tokens = [Token(wrong.get(t.text, t.text), t.confidence, t.bbox) for t in TOKENS["page_2300"] if t.text != "WAJAN"]
        self.assertEqual([c.key for c in match_columns(tokens)],
                         ["production_date", "section", "cane_label", "pan_number", "brix", "isi_kg", "gamping",
                          "tambah_kg", "grade", "hasil_kg", "jam_turun"])
        self.assertEqual([len(b["batches"]) for b in self.page("page_2300", tokens)["cane_blocks"]], [4, 2, 1])

    def test_doubtful_results_are_asked_instead_of_trusted(self):
        for text, confidence in (("8.81", .99), ("1284", .99), ("247", .6), ("149", .99)):
            with self.subTest(text=text, confidence=confidence):
                tokens = [Token(text, confidence, t.bbox) if t.text == "247" else t for t in TOKENS["page_2300"]]
                result = self.page("page_2300", tokens)["cane_blocks"][0]["batches"][2]["output"]["hasil_kg"]
                self.assertEqual((result["status"], result["raw_value"]), ("AMBIGUOUS", text))

    def test_column_that_drifts_on_a_curved_page_keeps_its_rows(self):
        moved = lambda t, shift: Token(t.text, t.confidence, (t.bbox[0], t.bbox[1] - shift, *t.bbox[2:]))
        tokens = [moved(t, .015 if t.center[0] > .9 else .008 if t.center[0] > .84 else 0)
                  if t.center[1] > .09 and t.center[0] > .5 else t for t in TOKENS["page_2300"]]
        rows = self.page("page_2300", tokens)["cane_blocks"][0]["batches"]
        self.assertEqual([r["cooking"]["jam_turun"]["normalized_value"] for r in rows], ["19:15", "20:15", "21:35", "22:00"])

    def test_tilted_photo_keeps_rows_in_their_section(self):
        from math import cos, radians, sin
        for degrees in (-4, 1.5, 6):
            with self.subTest(degrees=degrees):
                source = production_page(PAGES["page_2300"])
                width, height = source.size
                c, s = cos(radians(degrees)), sin(radians(degrees))
                image = source.rotate(-degrees, resample=Image.BICUBIC, fillcolor=(240, 240, 240))
                tokens = []
                for t in TOKENS["page_2300"]:
                    x, y = (t.center[0] - .5) * width, (t.center[1] - .5) * height
                    x, y = (x * c - y * s) / width + .5, (x * s + y * c) / height + .5
                    w, h = t.bbox[2:]
                    tokens.append(Token(t.text, t.confidence, (x - w / 2, y - h / 2, w, h)))
                note = self.page("page_2300", tokens, image)
                self.assertEqual([[r["output"]["hasil_kg"]["normalized_value"] for r in b["batches"]]
                                  for b in note["cane_blocks"]], [[284, 276, 247, 243], [231, 219], [268]])

    def test_layout_route_uses_the_page_and_places_words_from_the_enlarged_raster(self):
        from ocr_production_integration import read_layout_note
        image = production_page(PAGES["page_2300"]).resize((620, 930))
        sizes = []

        class Reader:
            def run(self, raster):
                sizes.append(raster.size)
                boxes = [(t, [v * n for v, n in zip(t.bbox, raster.size * 2)]) for t in TOKENS["page_2300"]]
                return [], [(t.text, t.confidence, [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]) for t, (x, y, w, h) in boxes], {}

        _, note, metadata = read_layout_note(image, True, asset="asset", schema_version="1.0.0", template_version="1.0.0",
                                             hint=None, factory="factory", cache=False, captured_on=date(2026, 9, 26), reader=Reader())
        self.assertEqual((metadata["layout_parser"], sizes), ("page", [(1200, 1800)]))
        self.assertEqual([len(b["batches"]) for b in note["cane_blocks"]], [4, 2, 1])

    def test_empty_page_is_not_a_note(self):
        tokens = [t for t in TOKENS["page_2200"] if t.bbox[1] < .09]
        self.assertIsNone(self.page("page_2200", tokens, production_page({"sections": []})))

    def test_written_forms(self):
        day = date(2026, 9, 27)
        self.assertEqual(complete_date("26-9-26", day), "2026-09-26")
        self.assertEqual(complete_date("26/9", day), "2026-09-26")
        self.assertEqual(complete_date("05 09 2026", day), "2026-09-05")
        self.assertEqual(complete_date("31/12", date(2027, 1, 2)), "2026-12-31")
        self.assertIsNone(complete_date("26/9", None))
        self.assertIsNone(complete_date("31/02", day))
        self.assertEqual(isi_parts("45 + 70"), (115, 45))
        self.assertEqual(isi_parts("115"), (115, None))
        self.assertEqual(normalized("net_weight_kg", "9.500"), 9500)
        self.assertEqual(normalized("jam_turun", "19.15"), "19:15")
        self.assertEqual(normalized("jam_turun", "16-20"), "16:20")


if __name__ == "__main__":
    unittest.main()
