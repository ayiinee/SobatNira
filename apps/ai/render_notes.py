"""Render truck and production notes from given values as photo-like JPEGs (showcase seeding).

Input: a JSON list on stdin, each item {"name", "type": "truck"|"production", ...values}.
Output: <directory>/<name>.jpg per item. Layouts follow synthetic_notes.py so OCR reads them the same way.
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
    note, draw, rng = paper((1160, 650 + 78 * bool(item.get("kloter"))), item["name"])
    ink = (28, 32, 66)
    lines = (f"TANGGAL: {item['date']}", f"PENGIRIM: {item['supplier']}", f"NO. KENDARAAN: {item['vehicle']}",
             f"BRIX: {item['brix']}", f"BERAT BERSIH: {item['weight']} KG", f"JENIS TEBU: {item['cane_type']}",
             f"OPERATOR: {item['operator']}") + ((f"KODE KLOTER: {item['kloter']}",) if item.get("kloter") else ())
    for index, line in enumerate(lines):
        draw.text((55 + rng.randint(-4, 4), 35 + index * 78), line, fill=ink, font=font(43))
    return photo(note, rng)


def production(item):
    rows = item["rows"]
    note, draw, rng = paper((1830, 300 + 65 * len(rows)), item["name"])
    ink = (28, 32, 66)
    for index, line in enumerate((f"TGL: {item['date']}", f"SIF: {item['shift']}", f"CHEF: {item['chef']}")):
        draw.text((20, 15 + index * 45), line, fill=ink, font=font(32))
    table = [("TEBU", "WAJAN", "BRIX", "ISI", "GAMPING", "JAM TURUN", "GRADE", "HASIL")]
    table += [(item["label"], str(r["wok"]), r["brix"], str(r["isi"]), r["lime"], r["time"], r["grade"], str(r["hasil"]))
              for r in rows]
    for y, row in enumerate(table):
        for x, value in enumerate(row):
            draw.text((20 + x * 215 + rng.randint(-3, 3), 170 + y * 65), value, fill=ink, font=font(32))
    return photo(note, rng)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    args.directory.mkdir(parents=True, exist_ok=True)
    for item in json.loads(sys.stdin.buffer.read().decode("utf-8-sig")):
        image = truck(item) if item["type"] == "truck" else production(item)
        image.save(args.directory / f"{item['name']}.jpg", quality=88)
    print("ok")
