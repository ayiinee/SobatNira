"""Render truck and production notes from given values as photo-like JPEGs (showcase seeding).

Input: a JSON list on stdin, each item {"name", "type": "truck"|"production_page", ...values}.
Output: <directory>/<name>.jpg per item. Layouts follow the factory receipt and the monthly production form.
"""

import argparse
import json
import random
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

from synthetic_notes import font


def paper(size, seed):
    rng = random.Random(seed)
    note = Image.new("RGB", size, (rng.randint(243, 250), rng.randint(238, 245), rng.randint(222, 232)))
    draw = ImageDraw.Draw(note)
    for y in range(28, size[1], 52):
        draw.line((0, y, size[0], y), fill=(205, 214, 228), width=2)
    return note, draw, rng


def photo(note, rng):
    # A hand-held photo: slight tilt, soft focus and a darker table around the paper.
    tilted = note.rotate(rng.uniform(-1.6, 1.6), resample=Image.BICUBIC, expand=True, fillcolor=(92, 84, 74))
    framed = Image.new("RGB", (tilted.width + 80, tilted.height + 80), (92, 84, 74))
    framed.paste(tilted, (40, 40))
    return framed.filter(ImageFilter.GaussianBlur(0.6))


def truck(item):
    note, draw, rng = paper((1160, 1080), item["name"])
    ink, black = (28, 32, 66), (30, 30, 30)
    draw.text((580, 70), "PABRIK GULA DEMO", fill=black, font=font(52), anchor="mm")
    draw.text((580, 130), "GULA MERAH TEBU", fill=black, font=font(38), anchor="mm")
    lines = (("TANGGAL", item["date"]), ("PENGIRIM", item["supplier"]), ("NO. KENDARAAN", item["vehicle"]),
             ("BRIX", item["brix"]), ("BERAT BERSIH", item["weight"]), ("JENIS TEBU", item["cane_type"]))
    for index, (name, value) in enumerate(lines):
        top = 190 + index * 92
        draw.rectangle((70, top, 1090, top + 92), outline=black, width=3)
        draw.text((100, top + 46), name, fill=black, font=font(36), anchor="lm")
        draw.text((520 + rng.randint(-4, 4), top + 46), str(value), fill=ink, font=font(44), anchor="lm")
    draw.line((490, 190, 490, 190 + 92 * len(lines)), fill=black, width=3)
    draw.text((880, 800), "OPERATOR", fill=black, font=font(34), anchor="mm")
    draw.line([(800 + step * 9, 880 + rng.randint(-32, 32)) for step in range(18)], fill=ink, width=4)
    draw.text((880, 950), "( .......................... )", fill=black, font=font(30), anchor="mm")
    return photo(note, rng)


# The printed monthly form: six kloter sections of five rows, each with room for one sticker.
EDGES = (45, 102, 182, 592, 658, 722, 846, 918, 984, 1046, 1120, 1195)
TOP, BODY, BOTTOM = 108, 178, 1738


def production_page(item):
    """The full form at 1240x1860. Sections without values keep their printed, empty lines."""
    note = Image.new("RGB", (1240, 1860), (252, 251, 248))
    draw = ImageDraw.Draw(note)
    ink, black = (28, 32, 66), (25, 25, 25)

    def put(column, y, value, size=25):
        draw.text(((EDGES[column] + EDGES[column + 1]) / 2, y), str(value), fill=ink, font=font(size), anchor="mm")

    draw.text((620, 66), "DATA PRODUKSI BULAN" + "." * 42, fill=black, font=font(26), anchor="mm")
    for x in EDGES:
        draw.line((x, TOP, x, BOTTOM), fill=black, width=3)
    for y in (TOP, BODY):
        draw.line((EDGES[0], y, EDGES[-1], y), fill=black, width=3)
    middle = (TOP + BODY) / 2
    draw.line((EDGES[1], middle, EDGES[2], middle), fill=black, width=2)
    for column, name in ((0, "TGL"), (2, "TEBU"), (4, "BRIX"), (5, "ISI"), (9, "HASIL")):
        draw.text(((EDGES[column] + EDGES[column + 1]) / 2, middle), name, fill=black, font=font(20), anchor="mm")
    for column, name, y in ((1, "SIF/", TOP + 18), (1, "CHEF", BODY - 17), (10, "Jam", TOP + 18), (10, "turun", BODY - 17)):
        draw.text(((EDGES[column] + EDGES[column + 1]) / 2, y), name, fill=black, font=font(18), anchor="mm")
    for column, name in ((3, "WAJAN"), (6, "GAMPING"), (7, "TAMBAH")):
        draw.text(((EDGES[column] + EDGES[column + 1]) / 2, middle), name, fill=black, font=font(13), anchor="mm")

    height = (BOTTOM - BODY) / 6
    for slot in range(6):
        top = BODY + slot * height
        draw.line((EDGES[0], top + height, EDGES[-1], top + height), fill=black, width=3)
        for row in range(1, 5):
            draw.line((EDGES[3], top + row * height / 5, EDGES[-1], top + row * height / 5), fill=black, width=2)
        section = item["sections"][slot] if slot < len(item["sections"]) else None
        if not section:
            continue
        put(0, top + 110, section["date"], 20)
        put(1, top + 70, section["shift"], 20)
        put(1, top + 150, section["chef"], 20)
        left, right, start = 202, 572, top + 38
        line = 46
        sticker = section["sticker"]
        draw.rounded_rectangle((left, start, right, start + 4 * line), radius=12, outline=black, width=4)
        for index in range(1, 4):
            draw.line((left, start + index * line, right, start + index * line), fill=black, width=2)
        for index, (name, value) in enumerate((("TGL. PROD.", sticker["date"]), ("PENGIRIM", sticker["supplier"]),
                                               ("BRIX", sticker["brix"]), ("BERAT BERSIH", sticker["weight"]))):
            y = start + index * line + line / 2
            draw.text((left + 14, y), name, fill=black, font=font(17), anchor="lm")
            draw.text((left + 140, y), ":", fill=black, font=font(17), anchor="lm")
            draw.text((left + 156, y), str(value), fill=ink, font=font(24), anchor="lm")
        y = start + 2.5 * line
        draw.text((left + 222, y), "JENIS TEBU", fill=black, font=font(15), anchor="lm")
        draw.text((left + 314, y), ":", fill=black, font=font(17), anchor="lm")
        draw.text((left + 324, y), sticker["cane_type"], fill=ink, font=font(17 if len(sticker["cane_type"]) > 2 else 24), anchor="lm")
        for index, row in enumerate(section["rows"]):
            y = top + (index + .5) * height / 5
            for column, key in enumerate(("wok", "brix", "isi", "lime", "tambah", "grade", "hasil", "time"), 3):
                if row.get(key) not in (None, ""):
                    put(column, y, row[key])
    return note


def _rows(*values):
    return [dict(zip(("wok", "brix", "isi", "lime", "tambah", "grade", "hasil", "time"), row)) for row in values]


_MAKMUR = {"date": "26/9", "shift": "PAGI", "chef": "TONO",
           "sticker": {"date": "26-09-2026", "supplier": "Kebun Makmur", "brix": "18,5", "cane_type": "BL", "weight": "9.500"},
           "rows": _rows(("1", "18", "115", "1/2", "24", "AP", "284", "19.15"), ("2", "18", "115", "1/2", "24", "AP", "276", "20.15"),
                         ("3", "18", "105", "1/4", "24", "BP", "247", "21.35"), ("1", "18", "95", "1/4", "24", "BP", "243", "22.00"))}
# One sheet photographed twice: at 22.00 with its first kloter, at 23.00 with two more.
PAGES = {
    "page_2200": {"sections": [_MAKMUR]},
    "page_2300": {"sections": [
        _MAKMUR,
        {"date": "26/9", "shift": "MALAM", "chef": "RUDI",
         "sticker": {"date": "26-09-2026", "supplier": "Kebun Rejo", "brix": "17", "cane_type": "BL", "weight": "8.640"},
         "rows": _rows(("2", "17", "45 + 70", "1 1/2", "14", "AP", "231", "22.20"), ("3", "17", "115", "1 1/2", "12", "AP", "219", "22.40"))},
        {"date": "26/9", "shift": "MALAM", "chef": "RUDI",
         "sticker": {"date": "25-09-2026", "supplier": "Kebun Makmur", "brix": "18", "cane_type": "BL", "weight": "7.300"},
         "rows": _rows(("1", "18", "115", "1 1/2", "19", "", "268", "23.00"),)},
    ]},
}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    args.directory.mkdir(parents=True, exist_ok=True)
    for item in json.loads(sys.stdin.buffer.read().decode("utf-8-sig")):
        image = truck(item) if item["type"] == "truck" else photo(production_page(item), random.Random(item["name"]))
        image.save(args.directory / f"{item['name']}.jpg", quality=88)
    print("ok")
