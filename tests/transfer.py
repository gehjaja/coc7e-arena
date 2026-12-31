"""Cold-start both mobile sandbox views on localhost, with gzip and a shaped link.

Only pass trusted snapshots. The local server exposes just the runtime files in
each build, mounted at a project subpath as on GitHub Pages.
"""
import argparse
from functools import partial
import gzip
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import shutil
from statistics import median
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright
from static_site import site_files


class Runtime(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def __init__(self, *args, files, **kwargs):
        self.files = files
        super().__init__(*args, **kwargs)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path not in self.files:
            self.send_error(404)
            return
        mime, data, compressed = self.files[path]
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        if compressed:
            self.send_header("Content-Encoding", "gzip")
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


def snapshot(builds):
    files = {}
    for name, index in builds.items():
        for key, path, mime in site_files(index):
            data = path.read_bytes()
            compress = mime.startswith("text/")
            if compress:
                data = gzip.compress(data, compresslevel=6, mtime=0)
            files[f"/{name}/{key}"] = mime, data, compress
    return files


def measure(browser, base, mode):
    page = browser.new_page(viewport={"width": 390, "height": 740}, device_scale_factor=1, locale="zh-CN")
    errors = []
    images = set()
    page.on("request", lambda r: images.add(r.url) if urlsplit(r.url).path.endswith(".webp") else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("requestfailed", lambda r: errors.append(r.url))
    page.on("response", lambda r: errors.append(r.url) if not r.ok else None)
    cdp = page.context.new_cdp_session(page)
    cdp.send("Network.enable")
    cdp.send("Network.emulateNetworkConditions", {
        "offline": False, "latency": 80, "downloadThroughput": 250000, "uploadThroughput": 125000,
    })
    # Count the first frame with the whole roster, ignoring any earlier loading message.
    graph = mode == "market"
    page.add_init_script("""
      const selector = location.hash === '#sandbox' ? '#sbGrid .sb-token' : '#sbRows tr';
      function ready() {
        const units = document.querySelectorAll(selector);
        if (units.length === 9 && units[0].getClientRects().length) {
          performance.mark('roster-ready');
        } else requestAnimationFrame(ready);
      }
      requestAnimationFrame(ready);
    """)
    page.goto(base + "?pack=market#sandbox" + ("" if graph else "-text"), wait_until="networkidle")
    page.wait_for_function("performance.getEntriesByName('roster-ready').length > 0")
    if graph:
        # The network may be idle while the board is still being created. Count completed images,
        # not just the first frame where the units have a size.
        page.wait_for_function("""() => {
          const files = performance.getEntriesByType('resource').map(r => new URL(r.name).pathname);
          return ['board.webp', 'market.webp'].every(name => files.some(path => path.endsWith('/'+name)));
        }""")
    else:
        assert not images, (base, mode, images)
    assert page.input_value("#sbScene") == "market"
    # Fourteen classic units plus nine per theme, also when comparing different releases.
    themes = page.locator("#sbScene optgroup option").count()
    assert themes > 0 and page.locator("#sbPalette [data-piece]").count() == 14 + themes * 9
    result = page.evaluate("""() => {
      const files = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')];
      return {
        roster_ms: Math.round(performance.getEntriesByName('roster-ready')[0].startTime),
        last_response_ms: Math.round(Math.max(...files.map(r=>r.responseEnd))),
        bytes: files.reduce((total,r)=>total+r.encodedBodySize,0),
        files: files.length,
        images: files.filter(r=>r.name.includes('.webp')).length
      };
    }""")
    assert not errors, errors
    assert (result["images"] > 0) == graph, (base, mode, result, images)
    page.close()
    return result


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--compare", type=Path, required=True, help="Earlier local index.html with its sibling assets")
    cli.add_argument("--samples", type=int, default=3)
    args = cli.parse_args()
    if args.samples < 1:
        cli.error("Use at least one sample")
    builds = {"before": args.compare, "current": Path(__file__).resolve().parents[1]/"index.html"}
    handler = partial(Runtime, files=snapshot(builds))
    modes = ("text", "market")
    samples = {name: {mode: [] for mode in modes} for name in builds}
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as play:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        browser = play.chromium.launch(executable_path=shutil.which("chromium"))
        try:
            for i in range(args.samples):
                for mode in modes:
                    for name in builds if i % 2 == 0 else reversed(builds):
                        base = f"http://127.0.0.1:{server.server_port}/{name}/"
                        samples[name][mode].append(measure(browser, base, mode))
        finally:
            browser.close()
            server.shutdown()
            thread.join()
    medians = {name: {mode: {key: median(r[key] for r in rows) for key in rows[0]}
                      for mode, rows in views.items()} for name, views in samples.items()}
    print(json.dumps({"chromium": browser.version, "trials": samples, "median": medians}, indent=2))


if __name__ == "__main__":
    main()
