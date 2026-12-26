"""One HTTP exchange or JSON job inside a disposable offline container."""
import base64
import contextlib
import http.client
import importlib
import importlib.metadata
import json
import os
from pathlib import Path
import select
import shutil
import socket
import socketserver
import subprocess
import sys
import threading
import time

from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

LIMIT = 12 * 1024 * 1024


def enable_model(settings, app_port):
    """Expose one temporary CoreGenie socket on the container's loopback."""
    class Relay(socketserver.BaseRequestHandler):
        def handle(self):
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as upstream:
                upstream.connect("/tool/" + settings["name"])
                peers = {self.request: upstream, upstream: self.request}
                while True:
                    ready, _, _ = select.select(list(peers), [], [], 45)
                    if not ready:
                        return
                    for source in ready:
                        chunk = source.recv(65536)
                        if not chunk:
                            return
                        peers[source].sendall(chunk)

    port = 18766 if app_port == 18765 else 18765
    relay = socketserver.ThreadingTCPServer(("127.0.0.1", port), Relay)
    relay.daemon_threads = True
    threading.Thread(target=relay.serve_forever, daemon=True).start()
    for prefix in ("LLM", "OPENAI"):
        os.environ[prefix + "_API_KEY"] = settings["token"]
        os.environ[prefix + "_BASE_URL"] = f"http://127.0.0.1:{port}/v1"
        os.environ[prefix + "_MODEL"] = settings["model"]


def check_dependencies():
    path = Path("requirements.txt")
    if not path.exists():
        return
    for line in path.read_text("utf-8-sig").splitlines():
        line = line.partition("#")[0].strip()
        if not line:
            continue
        try:
            dep = Requirement(line)
            if dep.url or dep.extras or dep.marker:
                raise ValueError
        except ValueError:
            raise ValueError(f"依赖声明不支持 {line[:100]}，请只写包名和版本范围。") from None
        try:
            version = importlib.metadata.version(canonicalize_name(dep.name))
        except importlib.metadata.PackageNotFoundError:
            raise ValueError(f"镜像未提供 {dep.name}，请更换依赖或联系管理员将它加入运行镜像。") from None
        if not dep.specifier.contains(version):
            raise ValueError(f"{line} 与镜像中的 {version} 不匹配，请验证兼容性后修改版本范围。")


def serve():
    module, symbol = sys.argv[2].split(":")
    app = getattr(importlib.import_module(module), symbol)
    port = int(os.environ["PORT"])
    if hasattr(app, "wsgi_app"):
        from werkzeug.serving import run_simple
        run_simple("127.0.0.1", port, app, use_reloader=False)
    else:
        import uvicorn
        uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")


def web(spec, req):
    os.environ.update(PORT=str(spec["port"]), HOST="127.0.0.1")
    entry = spec["entry"]
    args = [__file__, "serve", entry] if ":" in entry else [entry]
    with subprocess.Popen([sys.executable, "-B", *args], stdin=subprocess.DEVNULL,
                          stdout=sys.stderr) as process:
        try:
            deadline = time.monotonic() + 12
            while True:
                if process.poll() is not None:
                    raise RuntimeError("启动失败，请检查入口和依赖。")
                conn = http.client.HTTPConnection("127.0.0.1", spec["port"], timeout=42)
                try:
                    conn.connect()
                    break
                except ConnectionRefusedError:
                    if time.monotonic() > deadline:
                        raise RuntimeError(f"服务未监听端口 {spec['port']}，请检查 port 和启动入口。")
                    time.sleep(.04)
            conn.request(req["method"], req["path"], base64.b64decode(req["body"]),
                         {"Content-Type": req["type"], "Connection": "close"})
            resp = conn.getresponse()
            return resp.status, resp.getheader("Content-Type"), resp.getheader("Content-Disposition"), resp.read(LIMIT+1)
        finally:
            process.kill()


def execute(req):
    shutil.copytree("/tool", "/tmp/project", ignore=shutil.ignore_patterns(".cg-model-*"))
    os.chdir("/tmp/project")
    spec = req["spec"]
    if req.get("test"):
        check_dependencies()
    if req.get("llm"):
        enable_model(req["llm"], spec.get("port"))
    if spec["runtime"] == "python-web":
        return web(spec, req)
    sys.path.insert(0, os.getcwd())
    module, symbol = spec["entry"].split(":")
    payload = json.loads(base64.b64decode(req["body"]) or b"{}")
    result = getattr(importlib.import_module(module), symbol)(payload)
    if isinstance(result, bytes):
        return 200, "application/octet-stream", 'attachment; filename="'+spec["filename"]+'"', result
    return 200, "application/json", None, json.dumps(result).encode()


if __name__ == "__main__":
    if sys.argv[1:] == ["--check"]:
        import fastapi, flask, multipart, openai, pptx, uvicorn, dotenv
        print("CoreGenie Python runner ready")
    elif len(sys.argv) > 1:
        sys.path.insert(0, os.getcwd())
        serve()
    else:
        with contextlib.redirect_stdout(sys.stderr):
            status, mime, disposition, body = execute(json.load(sys.stdin))
        if len(body) > LIMIT:
            raise ValueError("返回文件超过 12 MB，请压缩文件。")
        print(json.dumps(dict(status=status, type=mime, disposition=disposition,
                              body=base64.b64encode(body).decode())))
