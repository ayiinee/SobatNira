"""Serve the actual repository FastAPI app and render only fixture pixels."""
import multiprocessing
import asyncio
from pathlib import Path
import socket
import sys

import uvicorn


def main():
    from ocr_service import warm_paddle
    from test_ocr_layout_first import make_sheet

    # Assert the inherited audit guard is active before loading native models.
    try:
        socket.getaddrinfo("should-never-resolve.invalid", 443)
    except RuntimeError as error:
        if "Non-loopback network blocked" not in str(error):
            raise
    else:
        raise RuntimeError("Offline acceptance guard is unavailable")

    image, _ = make_sheet(markers=("DEMO-SIM-018", "DEMO-SIM-019"), first_grade="AP BP")
    image.save(Path(sys.argv[2]), format="PNG")
    stop = Path(sys.argv[3])
    print("Warming offline PaddleOCR CPU worker", flush=True)
    warm_paddle()
    print("Offline PaddleOCR CPU worker is ready", flush=True)
    server = uvicorn.Server(uvicorn.Config("main:app", host="127.0.0.1", port=int(sys.argv[1]),
                                          access_log=False, log_level="warning"))

    async def serve():
        async def shutdown():
            while not stop.exists():
                await asyncio.sleep(.2)
            server.should_exit = True
        waiter = asyncio.create_task(shutdown())
        try:
            await server.serve()
        finally:
            waiter.cancel()

    asyncio.run(serve())


if __name__ == "__main__":
    multiprocessing.freeze_support()
    main()
