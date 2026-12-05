"""Loopback-only SobatNira annotation lab. No routes to production services."""
from argparse import ArgumentParser
import csv
from hashlib import sha256
from io import StringIO
from pathlib import Path
import re
from secrets import compare_digest, token_urlsafe
from sqlite3 import OperationalError
from uuid import UUID

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response

from pr05d_intake import DatasetError
from pr05d2_scoring import comparison_capture
from pr05d2_store import METHODOLOGY, Research, require
from pr05f_capability_view import load_matrix
from pr05f3_execution_proxy import ExecutionProxy
from pr05f7_readiness_view import load_readiness

STATIC = Path(__file__).with_name("pr05d2_ui")
HOST = re.compile(r"^127\.0\.0\.1(?::[0-9]{1,5})?$")
MAX_BODY = 2 * 1024 * 1024
SAFE_CODE = re.compile(r"^[A-Z][A-Z0-9_]{2,70}$")


def checked_state(research, image):
    research.source(image)
    with research.db() as db:
        state = research.state(db,image)
    require(state["phase"] in {"compare","final"},"BOTH_PASSES_REQUIRED")
    return state


def csv_safe(value):
    if isinstance(value,str) and value.lstrip().startswith(("=", "+", "-", "@", "\t", "\r", "\n")):
        return "'" + value
    return value


def build_app(root, reviewer, capability_matrix=None, execution_proxy=None, cutover_report=None):
    research = Research(root,reviewer)
    matrix = load_matrix(capability_matrix)
    readiness = load_readiness(cutover_report)
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    token = token_urlsafe(32)

    @app.middleware("http")
    async def local_only(request: Request, call_next):
        host = request.headers.get("host","")
        peer = request.client.host if request.client else ""
        if peer != "127.0.0.1" or not HOST.fullmatch(host) or request.headers.get("x-forwarded-host"):
            return JSONResponse({"error":"LOCAL_ONLY"},status_code=403)
        if request.method not in {"GET","HEAD"}:
            credential = request.headers.get("x-lab-token","")
            if request.headers.get("origin") != "http://" + host or not compare_digest(credential.encode(),token.encode()):
                return JSONResponse({"error":"LOCAL_ORIGIN_REQUIRED"},status_code=403)
            try:
                length = int(request.headers.get("content-length",""))
            except ValueError:
                length = -1
            if not 0 <= length <= MAX_BODY:
                return JSONResponse({"error":"INVALID_BODY_LENGTH"},status_code=413)
        try:
            response = await call_next(request)
        except Exception:
            return JSONResponse({"error":"RESEARCH_OPERATION_FAILED"},status_code=500)
        response.headers.update({
            "Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer",
            "Cross-Origin-Resource-Policy":"same-origin",
            "Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                                      "img-src 'self'; connect-src 'self'; object-src 'none'; "
                                      "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        })
        return response

    @app.exception_handler(DatasetError)
    async def dataset_error(_request, error):
        code = str(error)
        code = code if SAFE_CODE.fullmatch(code) else "INVALID_RESEARCH_INPUT"
        status = 404 if code == "IMAGE_NOT_FOUND" else 409 if code in {
            "PASS_LOCKED","STALE_DRAFT","COMPARISON_LOCKED","BOTH_PASSES_REQUIRED","FINAL_REFERENCE_REQUIRED"} else 422
        return JSONResponse({"error":code},status_code=status)

    @app.exception_handler(RequestValidationError)
    @app.exception_handler(KeyError)
    @app.exception_handler(TypeError)
    @app.exception_handler(AttributeError)
    @app.exception_handler(ValueError)
    @app.exception_handler(OSError)
    @app.exception_handler(OperationalError)
    async def bad_input(_request, _error):
        return JSONResponse({"error":"INVALID_RESEARCH_INPUT_OR_STORAGE"},status_code=422)

    @app.get("/")
    def dashboard():
        return FileResponse(STATIC/"index.html")

    @app.get("/ai-capabilities")
    def capabilities():
        return FileResponse(STATIC/"capabilities.html")

    @app.get("/api/ai-capabilities")
    def capability_results():
        if matrix is None:
            return JSONResponse({"error": "CAPABILITY_MATRIX_UNAVAILABLE"}, status_code=404)
        return matrix

    @app.get("/api/ai-executions/config")
    def execution_config():
        return {"available": execution_proxy is not None}

    @app.get("/api/cutover-readiness")
    def cutover_readiness():
        return {"available": readiness is not None, "report": readiness}

    @app.get("/api/ai-executions")
    async def executions(request: Request):
        if execution_proxy is None:
            return JSONResponse({"error": "EXECUTION_LEDGER_UNAVAILABLE"}, status_code=404)
        return await execution_proxy.read(request)

    @app.get("/api/ai-executions/{execution_id}")
    async def execution_timeline(request: Request, execution_id: UUID):
        if execution_proxy is None:
            return JSONResponse({"error": "EXECUTION_LEDGER_UNAVAILABLE"}, status_code=404)
        return await execution_proxy.read(request, execution_id)

    @app.get("/favicon.ico", include_in_schema=False)
    def favicon():
        return Response(status_code=204)

    @app.get("/ui/{name}")
    def asset_file(name: str):
        require(name in {"lab.css","lab.js","geometry.js","capabilities.js","executions.js","cutover-readiness.js"},
                "IMAGE_NOT_FOUND")
        return FileResponse(STATIC/name)

    @app.get("/api/session")
    def session():
        return {"token":token,"methodology":METHODOLOGY,"reviewer":research.reviewer}

    @app.get("/api/queue")
    def queue():
        items = research.queue()
        return {"items":items,"documents":len(research.documents),
                "field_status":"BLOCKED_FIELD_DATA" if not any(im["data_scope"]=="prospective_authorized_real"
                                                             for im in research.assets.values()) else "RESEARCH_ONLY",
                "holdout":"LOCKED","production":"NOT_AUTHORIZED"}

    @app.get("/api/images/{image}/source")
    def source_image(image: str):
        meta = research.asset(image)
        data = research.source(image)
        return Response(data,media_type={"PNG":"image/png","JPEG":"image/jpeg"}[meta["format"]])

    @app.get("/api/images/{image}/work")
    def work(image: str):
        return research.work(image)

    @app.post("/api/images/{image}/pass/{pass_number}/{action}")
    def save_pass(image: str, pass_number: int, action: str, body: dict):
        require(pass_number in (1,2) and action in {"draft","submit"},"INVALID_REVIEW_ACTION")
        return research.save(image,pass_number,body,action=="submit")

    @app.post("/api/images/{image}/final")
    def final(image: str, body: dict):
        return research.finalize(image,body)

    @app.get("/api/images/{image}/ocr")
    def ocr(image: str, method: str = "rgb"):
        state = checked_state(research,image)
        rows = state["final"]["annotations"] if state["final"] else None
        return comparison_capture(research,image,rows,method)

    @app.get("/api/images/{image}/audit")
    def audit(image: str):
        state = checked_state(research,image)
        return {"methodology":METHODOLOGY,"reviewer":research.reviewer,"dataset_version":research.original["dataset_version"],
                **research.meta(image),"events":state["events"]}

    @app.post("/api/images/{image}/variants")
    def variants(image: str, body: dict):
        from pr05d_preprocess import prepare
        source = research.asset(image)
        research.source(image)
        folder = research.child("derived")
        folder.mkdir(exist_ok=True)
        outcome = prepare(source,folder/token_urlsafe(12),workers=body.get("workers",2),memory_mib=512,
                          cache_dir=research.child("transform-cache"))
        research.source(image)
        return outcome

    @app.get("/api/images/{image}/export/{format}")
    def export_image(image: str, format: str):
        state = checked_state(research,image)
        require(state["final"] is not None,"FINAL_REFERENCE_REQUIRED")
        meta = research.meta(image)
        rows = state["final"]["annotations"]
        if format == "annotations":
            data = {"dataset_version":research.original["dataset_version"],"methodology":METHODOLOGY,
                    "independent_annotators":False,"holdout_eligible":False,"reviewer_id":research.reviewer,
                    "source_only":True,"annotations":rows,"finalized_at":state["final"]["at"],
                    "decisions":state["final"]["decisions"],"document":meta}
        elif format == "accuracy":
            captured = comparison_capture(research,image,rows)
            data = {key:value for key,value in captured.items() if key not in {"raw","structured"}}
        elif format == "sha256":
            data = {"image_id":image,"source_sha256":sha256(research.source(image)).hexdigest(),
                    "manifest_sha256":research.manifest_hash,"status":"VERIFIED"}
        elif format == "fields":
            output = StringIO(newline="")
            fields = ["image_id","block_id","row_id","field","status","raw_transcription","normalized_value","source_sha256"]
            writer = csv.DictWriter(output,fieldnames=fields)
            writer.writeheader()
            writer.writerows({k:csv_safe(row[k]) for k in fields} for row in rows)
            return Response(output.getvalue(),media_type="text/csv",
                            headers={"Content-Disposition":'attachment; filename="research-fields.csv"'})
        else:
            require(False,"IMAGE_NOT_FOUND")
        return JSONResponse(data,headers={"Content-Disposition":f'attachment; filename="research-{format}.json"'})

    @app.get("/api/export/manifest")
    def export_manifest():
        research.check_manifest()
        payload = {k:v for k,v in research.dataset.items() if k in {
            "dataset_version","documents","annotation_plan","similarity_reviews"}}
        return JSONResponse({**payload,"methodology":METHODOLOGY,"independent_annotators":False,
                             "holdout_eligible":False,"held_out":"LOCKED"},
                            headers={"Content-Disposition":'attachment; filename="research-manifest.json"'})

    return app


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--workspace",type=Path,required=True)
    parser.add_argument("--reviewer",required=True)
    parser.add_argument("--port",type=int,default=8765,choices=range(1024,65536),metavar="PORT")
    parser.add_argument("--capture-image",help="Run existing offline OCR lab once and exit")
    parser.add_argument("--capability-matrix", type=Path, help="Display a verified synthetic PR-05F matrix")
    parser.add_argument("--execution-api", help="Loopback NestJS origin for the owner execution ledger")
    parser.add_argument("--execution-tenant", type=UUID)
    parser.add_argument("--execution-factory", type=UUID)
    parser.add_argument("--cutover-report", type=Path, help="Read-only synthetic cutover-preflight JSON")
    args = parser.parse_args()
    import uvicorn
    try:
        if args.capture_image:
            from pr05c_lab import benchmark
            research = Research(args.workspace,args.reviewer)
            asset = research.asset(args.capture_image)
            research.source(args.capture_image)
            folder = research.child("captures",args.capture_image)
            benchmark(asset,folder,{},("rgb",),use_crops=True)
            research.source(args.capture_image)
            return
        execution_options = (args.execution_api, args.execution_tenant, args.execution_factory)
        if any(execution_options) and not all(execution_options):
            parser.error("Specify execution API, tenant and factory together")
        proxy = ExecutionProxy(*execution_options) if all(execution_options) else None
        app = build_app(args.workspace,args.reviewer,args.capability_matrix,proxy,args.cutover_report)
    except (DatasetError, OSError, KeyError, ValueError, TypeError, OperationalError):
        parser.exit(2,"RESEARCH_WORKSPACE_INVALID\n")
    uvicorn.run(app,host="127.0.0.1",port=args.port,access_log=False,proxy_headers=False)


if __name__ == "__main__":
    main()
