"""Generate a deterministic, synthetic-only OCR robustness matrix."""
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path

import cv2 as cv
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from ocr_lab_images import IDENTITY, point
from pr05b_dataset import private_path

SIZE = (720, 420)
CONDITIONS = ("normal", "low_illumination", "uneven_illumination", "shadow", "glare", "motion_blur",
              "defocus_blur", "low_contrast", "jpeg_reencoded", "perspective", "rotation", "partial_crop",
              "monochrome", "faded_text", "colored_sticky", "overlapping_sticky", "mixed_print_script")
COLUMNS = ((26, 154, "cane_label", "TEBU"), (154, 215, "pan_number", "WAJAN"),
           (215, 273, "brix", "BRIX"), (273, 339, "isi_kg", "ISI"),
           (339, 437, "gamping", "GAMPING"), (437, 510, "grade", "GRADE"),
           (510, 603, "hasil_kg", "HASIL"), (603, 698, "jam_turun", "JAM TURUN"))
Y = (106, 164, 222, 280, 338)
NOTE_BOXES = ((36, 119, 144, 151), (36, 234, 144, 266))
COLORS = ("YELLOW", "GREEN")
PALETTE = {"YELLOW": (249, 215, 101), "GREEN": (116, 215, 159)}


def sheet(*, colored=True, overlap=False, faded=False, script=False):
    image = Image.new("RGB", SIZE, (252, 250, 244))
    draw = ImageDraw.Draw(image)
    bold = ImageFont.load_default(size=19)
    normal = ImageFont.load_default(size=18)
    draw.text((25, 14), "DATA PRODUKSI", fill="#24201d", font=bold)
    draw.text((25, 43), "TGL 16-11-2026   SIF A", fill="#24201d", font=normal)
    draw.rectangle((26, 72, 698, Y[-1]), outline="#3c392f", width=2)
    for left, right, _, label in COLUMNS:
        draw.line((left, 72, left, Y[-1]), fill="#3c392f", width=2)
        draw.text(((left+right)//2, 88), label, fill="#201b16", anchor="mm", font=bold)
    for top in Y:
        draw.line((26, top, 698, top), fill="#3c392f", width=2)
    geometry = {"rows": [], "blocks": [], "sticky_notes": [], "fields": []}
    for index, color in enumerate(COLORS):
        left, top, right, bottom = NOTE_BOXES[index]
        # A second note covers part of the first. Ground truth keeps visible areas only.
        if overlap:
            left, right = 37 + index*40, 121 + index*29
            top, bottom = 127 + index*22, 183 + index*11
        draw.rectangle((left, top, right, bottom), fill=PALETTE[color] if colored else "#d9d7d1")
        draw.text((left+7, top+9), f"LOT-{index+1}", fill="#1a211a", font=normal)
        box = (left, top, right, bottom)
        visible = [box]
        if overlap and index == 0:
            visible = [(left, top, right, top+22), (left, top+22, left+40, bottom)]
        geometry["sticky_notes"].append({"id":f"s{index+1}", "rect":box, "visible_rects":visible,
                                          "color":color if colored else None})
        geometry["blocks"].append({"id":f"b{index+1}",
            "rect":(26,Y[index*2],698,Y[index*2+2])})
    script_words = []
    for index, (top, bottom) in enumerate(zip(Y, Y[1:]), 1):
        row, block = f"r{index}", f"b{1+(index-1)//2}"
        geometry["rows"].append({"id":row,"block_id":block,"rect":(26,top,698,bottom)})
        values = (str(1 + (index-1)%2), "18", "115", "2", ("AP","BP","AP","CP")[index-1],
                  str(20+index), f"{7+index:02d}:10")
        for (left, right, key, _), value in zip(COLUMNS[1:], values, strict=True):
            center = ((left+right)//2, (top+bottom)//2)
            ink = "#b3afa1" if faded and key in {"grade","hasil_kg"} else "#201b16"
            if script and key in {"grade","hasil_kg"}:
                script_words.append((value, center))
            else:
                draw.text(center, value, fill=ink, anchor="mm", font=normal)
            geometry["fields"].append({"row_id":row, "field":key, "rect":(left+3,top+4,right-3,bottom-4),
                "raw_transcription":value,"normalized_value":int(value) if key in {"hasil_kg","brix","isi_kg","gamping"} else value})
    if script_words:
        raster = np.asarray(image).copy()
        font = cv.FONT_HERSHEY_SCRIPT_SIMPLEX
        for value,(x,y) in script_words:
            (width,height), _ = cv.getTextSize(value,font,.76,1)
            cv.putText(raster,value,(x-width//2,y+height//2),font,.76,(32,27,22),1,cv.LINE_AA)
        image = Image.fromarray(raster)
    return image, geometry


def disturb(image, condition):
    rgb = np.asarray(image)
    h,w = rgb.shape[:2]
    yy,xx = np.mgrid[:h,:w]
    inverse = IDENTITY
    detail = {}
    if condition in {"low_illumination","uneven_illumination","shadow","glare","low_contrast"}:
        factor, bias = 1, 0
        if condition == "low_illumination":
            factor = .43
        elif condition == "uneven_illumination":
            factor = (.40+.58*xx/w)[:, :, None]
        elif condition == "shadow":
            factor = (1-.55/(1+np.exp(np.clip((xx-.52*w-.27*(yy-h/2))/7,-40,40))))[:,:,None]
        elif condition == "glare":
            bias = 124*np.exp(-((xx-.77*w)**2+(yy-.49*h)**2)/(2*55**2))[:,:,None]
        else:
            factor,bias = .28,146
        rgb = np.uint8(np.clip(rgb*factor+bias,0,255))
    elif condition == "motion_blur":
        kernel = np.zeros((11,11),np.float32)
        np.fill_diagonal(kernel,1/11)
        rgb = cv.filter2D(rgb,-1,kernel)
    elif condition == "defocus_blur":
        rgb = cv.GaussianBlur(rgb,(11,11),2.3)
    elif condition in {"perspective","rotation"}:
        if condition == "perspective":
            src = np.float32(((0,0),(w,0),(w,h),(0,h)))
            dst = np.float32(((.16*w,.11*h),(.91*w,.03*h),(.99*w,.94*h),(.025*w,.94*h)))
            matrix = cv.getPerspectiveTransform(src,dst)
        else:
            rotation = cv.getRotationMatrix2D((w/2,h/2),5.0,.90)
            matrix = np.vstack((rotation,(0,0,1)))
        rgb = cv.warpPerspective(rgb,matrix,(w,h),borderValue=(62,65,65))
        inverse = np.linalg.inv(matrix).tolist()
    elif condition == "partial_crop":
        rgb = rgb[:294,64:,:]
        inverse = ((1,0,64),(0,1,0),(0,0,1))
        detail["visible_policy"] = "Only complete field and row bands enter scored reference. Sticky notes use visible in-frame region."
    return Image.fromarray(rgb), inverse, detail


def source_box(rect, forward, size, *, clipped=False):
    x,y,r,b = rect
    polygon = [point(forward,a,c) for a,c in ((x,y),(r,y),(r,b),(x,b))]
    left, top = map(min,zip(*polygon))
    right, bottom = map(max,zip(*polygon))
    w,h = size
    if not clipped and (left < -1e-5 or top < -1e-5 or right > w+1e-5 or bottom > h+1e-5):
        return None
    left,top,right,bottom = max(0,left),max(0,top),min(w,right),min(h,bottom)
    if left >= right or top >= bottom:
        return None
    return [left/w,top/h,(right-left)/w,(bottom-top)/h]


def make_reference(geometry, inverse, size, case):
    forward = np.linalg.inv(inverse)
    result = {"rows": [],"blocks": [],"sticky_notes": [],"fields": []}
    full_rows = set()
    for row in geometry["rows"]:
        # Use the full cooking/data area as the geometry reference; exclude lost row bands.
        _,t,r,b = row["rect"]
        box = source_box((154,t,r,b),forward,size)
        if box:
            full_rows.add(row["id"])
            result["rows"].append({"row_id":row["id"],"block_id":row["block_id"],"source_bbox":box})
    for block in geometry["blocks"]:
        _,t,r,b = block["rect"]
        box = source_box((154,t,r,b),forward,size)
        if box:
            result["blocks"].append({"block_id":block["id"],"source_bbox":box})
    # For a crop with a clipped kloter, do not call a partial inventory complete.
    if case == "partial_crop":
        result.pop("blocks")
    for sticky in geometry["sticky_notes"]:
        visible = [box for rect in sticky["visible_rects"] if (box := source_box(rect,forward,size,clipped=True))]
        if visible:
            main = source_box(sticky["rect"],forward,size,clipped=True)
            result["sticky_notes"].append({"sticky_id":sticky["id"],"source_bbox":main,
                                           "visible_regions":visible,"color":sticky["color"]})
    for field in geometry["fields"]:
        if field["row_id"] not in full_rows:
            continue
        box = source_box(field["rect"],forward,size)
        if box:
            result["fields"].append({**{k:v for k,v in field.items() if k != "rect"},"source_bbox":box})
    return result


def generate(folder):
    root = private_path(folder)
    root.mkdir(parents=True,exist_ok=False)
    for condition in CONDITIONS:
        colored = condition in {"colored_sticky","overlapping_sticky","mixed_print_script"}
        source, geometry = sheet(colored=colored,overlap=condition=="overlapping_sticky",
                                 faded=condition=="faded_text",script=condition=="mixed_print_script")
        image, inverse, detail = disturb(source,condition)
        if condition == "monochrome":
            image = image.convert("L").convert("RGB")
        fmt = "JPEG" if condition == "jpeg_reencoded" else "PNG"
        name = f"{condition}."+("jpg" if fmt=="JPEG" else "png")
        path = root/name
        image.save(path,format=fmt,**({"quality":28,"subsampling":2,"optimize":False} if fmt=="JPEG" else {}))
        digest = sha256(path.read_bytes()).hexdigest()
        reference = make_reference(geometry,inverse,image.size,condition)
        reference.update(image_id=condition,source_sha256=digest)
        # Printed gray stickies are physical annotations but are not colored-region targets.
        reference["color_regions"] = [dict(note) for note in reference["sticky_notes"] if note["color"]]
        item = {"image_id":condition,"physical_document_id":"synthetic-pr05c1-sheet",
                "data_scope":"SYNTHETIC","split":"synthetic_robustness",
                "path":name,"format":fmt,"asset_sha256":digest,"document_type":"PRODUCTION_NOTE",
                "generator_version":"pr05c1-v1","condition":condition,"image_to_base":inverse,
                "condition_notes":detail,"reference":reference}
        (root/f"{condition}.json").write_text(json.dumps(item,indent=2)+"\n",encoding="utf-8")
    return root

