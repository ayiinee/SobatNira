"""Create a false-identity, synthetic-only browser lab outside Git."""
from argparse import ArgumentParser
from pathlib import Path
from hashlib import sha256

import numpy as np
from PIL import Image, ImageDraw

from pr05b_dataset import private_path
from pr05c1_fixtures import sheet
from pr05d2_store import now, json_text

DEMO_ID = "production-demo"
FIRST = "synthetic-photo-01"
SECOND = "synthetic-photo-02"


def build_demo(root, *, with_revision=True):
    root = private_path(root)
    root.mkdir(parents=True,exist_ok=False)
    assets = root/"assets"
    assets.mkdir()
    original, _ = sheet(colored=True)
    draw = ImageDraw.Draw(original)
    draw.text((495,20),"SYNTHETIC",fill="#784f1f")
    images, submissions, annotation_plan = [], [], []
    for index,image_id in enumerate((FIRST,SECOND) if with_revision else (FIRST,),1):
        image = original.copy()
        if index==2:
            raster = np.asarray(image)
            image = Image.fromarray(np.uint8(np.clip(raster * .91,0,255)))
        path = assets/f"{image_id}.png"
        image.save(path)
        current = f"rev-{index:02d}"
        info = {"image_id":image_id,"relative_path":path.name,"asset_sha256":sha256(path.read_bytes()).hexdigest(),
                "image_dimensions":list(image.size),"format":"PNG","permission_status":"AUTHORIZED_LOCAL_RESEARCH",
                "permission_ref":"synthetic-fixture","anonymization_status":"VERIFIED_ANONYMIZED",
                "anonymization_review":"generated-local-fixture","ingestion_timestamp":now(),
                "conditions":{"lighting":"Sintetis" if index==1 else "Redup-sintetis","perspective":"Frontal","color":"Warna",
                              "compression":"Lossless","crop":"Utuh","handwriting":"Cetak-sintetis"}}
        images.append(info)
        submissions.append({"image_id":image_id,"submission_id":f"submission-{index:02d}","revision_id":current,
                            "revision_order":index,"parent_revision_id":"rev-01" if index==2 else None,
                            "ingestion_timestamp":now()})
        annotation_plan.append({"image_id":image_id,"blocks":{"kloter-a":["baris-1","baris-2"],
                                                            "kloter-b":["baris-3","baris-4"]}})
    document = {"physical_document_id":DEMO_ID,"document_type":"PRODUCTION_NOTE","split":"development",
                "split_group_id":"synthetic-demo-group","data_scope":"synthetic_control","images":images,"submissions":submissions}
    manifest = {"dataset_version":"pr05d-v1","documents":[document],"annotation_plan":annotation_plan,
                "similarity_reviews":[]}
    (root/"manifest.json").write_text(json_text(manifest)+"\n",encoding="utf-8")
    return manifest


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("workspace",type=Path)
    parser.add_argument("--capture",action="store_true")
    args = parser.parse_args()
    manifest = build_demo(args.workspace)
    if args.capture:
        from pr05c_lab import benchmark
        document = manifest["documents"][0]
        image = document["images"][0]
        asset = {**image,"path":args.workspace/"assets"/image["relative_path"],"document_type":document["document_type"],
                 "physical_document_id":DEMO_ID,"data_scope":"synthetic_control"}
        benchmark(asset,args.workspace/"captures"/FIRST,{},("rgb",),use_crops=True)


if __name__ == "__main__":
    main()
