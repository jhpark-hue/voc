"""Start and sample an isolated llama-server; stop it when the parent closes stdin."""
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time

binary, model, port, embedding = sys.argv[1:]
args = [binary, "--model", model, "--port", port, "--host", "127.0.0.1",
        "--threads", "4", "--threads-batch", "4", "--parallel", "1",
        "--n-gpu-layers", "0", "--ctx-size", "8192", "--batch-size", "2048",
        "--ubatch-size", "2048", "--no-webui"]
if embedding == "yes":
    args.extend(["--embedding", "--pooling", "cls"])
with subprocess.Popen(args, stdout=sys.stderr, stderr=sys.stderr,
                      env={**os.environ, "LD_LIBRARY_PATH": str(Path(binary).parent)}) as server:
    def stop_on_eof():
        while os.read(0, 256):
            pass
        if server.poll() is None:
            server.terminate()

    threading.Thread(target=stop_on_eof, daemon=True).start()
    try:
        while server.poll() is None:
            try:
                status = Path(f"/proc/{server.pid}/status").read_text()
                record = {}
                for line in status.splitlines():
                    if line.startswith("VmRSS:"):
                        record["rss"] = int(line.split()[1]) * 1024
                if record:
                    print(json.dumps(record), flush=True)
            except FileNotFoundError:
                break
            time.sleep(.1)
    finally:
        if server.poll() is None:
            server.terminate()
    sys.exit(server.wait())
