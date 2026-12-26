"""Measure one local build at a time. Requires the same Playwright setup as browser.py.

CPU is for the game renderer relative to one core. Linux PSS includes the JS heap. The browser
total includes the renderer and all other processes listed by that Chromium instance via CDP.
No requests leave localhost.
"""
import argparse
import hashlib
import json
import platform
import shutil
import statistics
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

MIB = 1024 * 1024
SITE = "http://localhost/"


def frame_pid(cdp, page):
    # A new browser can have extra idle renderers. Only sample the page's own process.
    found = []

    def collect(data):
        for evt in data["value"]:
            if evt.get("name") == "TracingStartedInBrowser":
                for frame in evt["args"]["data"].get("frames", []):
                    if frame.get("isOutermostMainFrame") and frame["url"].startswith(SITE):
                        found.append(frame["processId"])

    cdp.on("Tracing.dataCollected", collect)
    cdp.send("Tracing.start", {"categories": "devtools.timeline,disabled-by-default-devtools.timeline"})
    page.evaluate("document.body.offsetHeight")
    cdp.send("Tracing.end")
    for _ in range(40):
        page.wait_for_timeout(25)
        if found:
            return found[0]
    raise RuntimeError("Could not identify the renderer for this Chromium version")


def resident(pid):
    # Linux PSS apportions shared pages instead of counting all of them for every process.
    try:
        lines = Path(f"/proc/{pid}/smaps_rollup").read_text().splitlines()
        return next(int(x.split()[1])/1024 for x in lines if x.startswith("Pss:"))
    except (OSError, StopIteration):
        return None


def memory_snapshot(session, renderer):
    """Keep the single renderer measurement even if a sibling exits during the snapshot."""
    own = resident(renderer)
    if own is None:
        return {}
    data = {"pss_MiB": own}
    rows = session.send("SystemInfo.getProcessInfo")["processInfo"]
    ids = {row["id"] for row in rows}
    if renderer not in ids:
        return data
    total = own
    for pid in ids - {renderer}:
        size = resident(pid)
        if size is None:
            return data
        total += size
    data.update(browser_pss_MiB=total, browser_processes=len(ids))
    return data


def trial(play, path, mode, seconds):
    browser = play.chromium.launch(executable_path=shutil.which("chromium"))
    try:
        page = browser.new_page(viewport={"width": 1366, "height": 768}, device_scale_factor=1, locale="zh-CN")
        page.set_default_timeout(12000)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))

        def offline(route):
            if route.request.url == SITE:
                route.fulfill(path=path, content_type="text/html; charset=utf-8")
            else:
                errors.append(route.request.url)
                route.abort()

        page.route("**/*", offline)
        cdp = page.context.new_cdp_session(page)
        processes = browser.new_browser_cdp_session()
        sandbox = mode in ("graph", "text")
        page.goto(SITE + {"home": "", "arena": "", "graph": "#sandbox", "text": "#sandbox-text"}[mode])
        if sandbox:
            page.wait_for_selector("#sandboxDialog[open]")
            assert page.locator("#sbGraphic").is_visible() == (mode == "graph")
            assert page.locator("#sbText").is_visible() == (mode == "text")
        else:
            page.wait_for_selector(".unit-card")
        page.wait_for_function("performance.getEntriesByType('paint').some(e=>e.name==='first-contentful-paint')")
        pid = frame_pid(cdp, page)
        page.wait_for_timeout(600)

        def cpu():
            rows = processes.send("SystemInfo.getProcessInfo")["processInfo"]
            return next(x["cpuTime"] for x in rows if x["id"] == pid)

        def memory(prefix="", live=False):
            if not live:
                cdp.send("HeapProfiler.collectGarbage")
                metrics[prefix+"js_MiB"] = cdp.send("Runtime.getHeapUsage")["usedSize"]/MIB
            for key, value in memory_snapshot(processes, pid).items():
                metrics[prefix+key] = value

        def sample():
            start, before = time.perf_counter(), cpu()
            page.wait_for_timeout(seconds*1000)
            return (cpu()-before)*100/(time.perf_counter()-start)

        metrics = page.evaluate("""() => ({
          load_ms:performance.getEntriesByType('navigation')[0].loadEventEnd,
          paint_ms:performance.getEntriesByName('first-contentful-paint')[0].startTime,
          dom_elements:document.querySelectorAll('*').length,
          animations:document.getAnimations().filter(a=>a.playState==='running').length,
          canvas_px:[...document.querySelectorAll("canvas")].reduce((sum,c)=>sum+c.width*c.height,0)
        })""")
        memory()
        metrics["idle_cpu_pct"] = sample()
        if mode != "home":
            page.fill("#sbSeed" if sandbox else "#seed", "1928")
            page.click("#sbRun" if sandbox else "#btnStart")
            pause = page.locator("#sbRun" if sandbox else "#btnPause")
            assert pause.is_visible() and pause.inner_text().strip().startswith("暂停")
            metrics["play_cpu_pct"] = sample()
            if sandbox:
                metrics["played_steps"] = int(page.locator("#sbStepCount").inner_text())
            else:
                metrics["played_steps"] = int(page.locator("#reviewIndex").text_content().split("/")[0])
                metrics["play_canvas_px"] = page.locator("#vfxCanvas").evaluate("c=>c.width*c.height")
            memory("play_live_", live=True)
            if pause.is_visible() and pause.inner_text().strip().startswith("暂停"):
                pause.click()
            else:
                print("Match finished inside the measurement interval. Use fewer seconds for playback CPU.")
            # In the arena the last projectile and its particles can outlive the pause.
            page.wait_for_timeout(550 if sandbox else 2600)
            memory("paused_")
        assert not errors, errors
        return browser.version, {k:round(v,3) for k,v in metrics.items() if v is not None}
    finally:
        browser.close()


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--page", type=Path, default=Path(__file__).resolve().parents[1]/"index.html")
    cli.add_argument("--compare", type=Path, help="Compare with a trusted local HTML file, alternating which build runs first")
    cli.add_argument("--modes", nargs="+", choices=("home", "arena", "graph", "text"),
                     default=["home", "graph", "text"], help="Include arena to play the main battle on the home page")
    cli.add_argument("--samples", type=int, default=3)
    cli.add_argument("--seconds", type=float, default=4.0)
    cli.add_argument("--output", type=Path)
    args = cli.parse_args()
    if args.samples < 1 or args.seconds < 1:
        cli.error("Use at least one sample and one second per interval")
    builds = [("current", args.page.resolve())]
    if args.compare:
        builds.insert(0, ("before", args.compare.resolve()))
    reports = {}
    for name, path in builds:
        if args.output and path == args.output.resolve():
            cli.error("Choose a separate output file for the measurements")
        reports[name] = {"bytes": path.stat().st_size, "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                         "os": platform.system(), "interval_s": args.seconds, "viewport": "1366x768 @1x",
                         "trials": {mode: [] for mode in args.modes}}
    with sync_playwright() as play:
        for i in range(args.samples):
            for mode in args.modes:
                for name, path in builds if i % 2 == 0 else reversed(builds):
                    report = reports[name]
                    report["chromium"], metrics = trial(play, path, mode, args.seconds)
                    report["trials"][mode].append(metrics)
                    print(i+1, name, mode, metrics, flush=True)
    for name, path in builds:
        report = reports[name]
        if report["sha256"] != hashlib.sha256(path.read_bytes()).hexdigest():
            raise RuntimeError(f"{path} changed while the benchmark was running")
        report["median"] = {
            mode: {k: round(statistics.median(t[k] for t in rows), 3) for k in rows[0] if all(k in t for t in rows)}
            for mode, rows in report["trials"].items()
        }
        print(name, json.dumps(report["median"], indent=2))
    if args.output:
        data = reports if args.compare else reports["current"]
        args.output.write_text(json.dumps(data, indent=2)+"\n", encoding="utf-8")


if __name__ == "__main__":
    main()
