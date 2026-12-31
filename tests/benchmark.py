"""Measure one local build at a time. Requires the same Playwright setup as browser.py.

CPU is relative to one core. Linux PSS includes the JS heap. Browser totals include the game
renderer and all other processes listed by that Chromium instance via CDP.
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
from static_site import SITE, serve_local, site_files

MIB = 1024 * 1024
FULL_ROSTER = Path(__file__).resolve().parents[1]/"docs/sandbox-40.json"
ENDLESS_CAMP = FULL_ROSTER.with_name("endless-0.json")
FRONT_CAMP = FULL_ROSTER.with_name("frontline-13.json")
FRONT_VIEWS = {"frontline", "rescue", "rescue-text"}
STRESS_VIEWS = {"graph40": "graph", "text40": "text"}
SALVO_VIEWS = {"salvo": "graph", "salvo-text": "text"}
LITE_VIEWS = {"arena-lite": "arena", "salvo-lite": "salvo", "field-lite": "field", "rescue-lite": "rescue"}
VIEWPORTS = {"market": (390, 740), "arena-mobile": (390, 740)}
ARENA_SCENES = {"arena-mobile": "harbor", "arena-duel": "duel", "arena-tank": "tank_vs_mythos",
                "arena-heavy": "heavy_firepower"}
DESKTOP = (1366, 768)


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


def cpu_usage(before, after, renderer, seconds):
    """Report the renderer independently when the browser's process list changes."""
    delta = after[renderer] - before[renderer]
    if delta < 0:
        raise RuntimeError("Renderer CPU time reset during measurement")
    data = {"cpu_pct": delta * 100 / seconds}
    if before.keys() == after.keys() and all(after[p] >= before[p] for p in before):
        data["browser_cpu_pct"] = sum(after[p] - before[p] for p in before) * 100 / seconds
    return data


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


def measure_analysis(page, cpu):
    # Same six fighters as the small Node fixture, using the UI's default 500 games per distance.
    page.select_option("#scenario", "default")
    page.fill("#seed", "1928")
    page.click("#btnAnalysis")
    assert page.input_value("#sampleSize") == "500"
    start = cpu()
    rows = page.evaluate("""async () => {
      const button = document.querySelector('#runAnalysis');
      const results = document.querySelector('#labResults');
      const times = [];
      for (let n = 0; n < 6; n++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        const row = await new Promise((resolve, reject) => {
          const watcher = new MutationObserver(() => {
            if (results.hidden) return;
            const ms = performance.now() - t;
            watcher.disconnect();
            clearTimeout(deadline);
            resolve({ms, games: document.querySelector('#labProgress').value,
                     rates: [...document.querySelectorAll('[data-result-distance]')].map(b=>b.getAttribute('aria-label'))});
          });
          const deadline = setTimeout(() => {
            watcher.disconnect();
            reject(new Error('Analysis did not complete'));
          }, 10000);
          watcher.observe(results, {attributes: true, attributeFilter: ['hidden']});
          const t = performance.now();
          button.click();
        });
        times.push(row);
      }
      return times;
    }""")
    assert len(rows) == 6
    cpu_ms = (cpu()-start)*1000/len(rows)
    assert len(rows[0]["rates"]) == 3 and all(rows[0]["rates"])
    assert all(r["games"] == 1500 and r["rates"] == rows[0]["rates"] for r in rows)
    return {"analysis_first_ms": rows[0]["ms"], "analysis_repeat_ms": statistics.median(r["ms"] for r in rows[1:]),
            "analysis_cpu_ms_per_batch": cpu_ms, "analysis_games_per_batch": 1500}


def assets(index):
    return {key: {"bytes": file.stat().st_size, "sha256": hashlib.sha256(file.read_bytes()).hexdigest()}
            for key, file, _ in site_files(index) if key}


def trial(play, path, mode, seconds):
    browser = play.chromium.launch(executable_path=shutil.which("chromium"))
    try:
        lite = mode in LITE_VIEWS
        mode = LITE_VIEWS.get(mode, mode)
        width, height = VIEWPORTS.get(mode, DESKTOP)
        page = browser.new_page(viewport={"width": width, "height": height}, device_scale_factor=1,
                                locale="zh-CN", reduced_motion="no-preference")
        page.set_default_timeout(12000)
        if lite:
            page.add_init_script("localStorage.setItem('coc7e-arena.lite.v1','1')")
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))

        requested = set()
        page.on("request", lambda request: requested.add(request.url.partition("?")[0]))
        serve_local(page, path, errors)
        cdp = page.context.new_cdp_session(page)
        processes = browser.new_browser_cdp_session()
        view = "frontline" if mode in FRONT_VIEWS else {"market":"graph", "field":"endless", **SALVO_VIEWS, **STRESS_VIEWS}.get(mode, mode)
        sandbox = view in ("graph", "text")
        query = "?pack=market" if mode == "market" else "?scene=salvo" if mode in SALVO_VIEWS else ""
        if view in ("endless", "frontline"):
            # Resume a real, reproducible wave before the random draft can request other portraits.
            camp = FRONT_CAMP if view == "frontline" else ENDLESS_CAMP
            encoded = json.dumps(camp.read_text(encoding="utf-8"))
            page.add_init_script(f"localStorage.setItem('coc7e-arena.{view}.v1',{encoded})")
        page.goto(SITE + query + {"graph": "#sandbox", "text": "#sandbox-text", "endless": "#endless", "frontline": "#frontline"}.get(view, ""))
        if sandbox:
            page.wait_for_selector("#sandboxDialog[open]")
            assert page.locator("#sbGraphic").is_visible() == (view == "graph")
            assert page.locator("#sbText").is_visible() == (view == "text")
            if mode == "market":
                assert page.input_value("#sbScene") == "market"
                assert page.locator("#sbGrid .sb-token").count() == 9
            if mode in SALVO_VIEWS:
                assert page.input_value("#sbScene") == "salvo" and page.input_value("#sbSeed") == "1928"
                page.click("#sbPrepare")
                page.click("#sbSuggest")
                assert page.input_value("#sbTarget") == "5"
                page.click("#sbIssue")
            if mode in STRESS_VIEWS:
                page.set_input_files("#sbFile", FULL_ROSTER)
                page.click("#sbAcceptImport")
                page.select_option("#sbSpeed", "8")
                units = page.locator("#sbGrid .sb-token" if view == "graph" else "#sbRows tr")
                assert units.count() == 40 and page.input_value("#sbSpeed") == "8"
        elif view == "frontline":
            page.click('[data-rescue="true"]')
            assert "父神达贡" in page.inner_text("#expThreat")
            if mode != "frontline":
                page.click("#expCommand")
                page.wait_for_selector("#sbDuty")
                if mode == "rescue-text":
                    page.click("#sbViewText")
                    assert page.locator("#sbRows tr").count() == 7
                else:
                    assert page.locator("#sbGrid .sb-token").count() == 7
                sandbox = True
        elif view == "endless":
            page.wait_for_selector('#expCamp [data-recruit="tank_120mm"]')
            if mode == "field":
                # The second route has 28 actions with this team, enough for a full playback sample.
                page.click('[data-recruit="tank_120mm"]')
                page.click('[data-road="1"]')
                page.click("#expCommand")
                page.wait_for_selector("#sbDuty")
                assert page.locator("#sbGrid .sb-token").count() == 6
                sandbox = True
        else:
            page.wait_for_selector(".unit-card")
            if mode in ARENA_SCENES:
                page.select_option("#scenario", ARENA_SCENES[mode])
                mode = "arena"
        if lite:
            assert page.locator("html.lite-motion").count() == 1
        page.wait_for_function("performance.getEntriesByType('paint').some(e=>e.name==='first-contentful-paint')")
        pid = frame_pid(cdp, page)
        page.wait_for_timeout(600)

        def cpu_times():
            rows = processes.send("SystemInfo.getProcessInfo")["processInfo"]
            return {x["id"]: x["cpuTime"] for x in rows}

        def memory(prefix="", live=False):
            if not live:
                cdp.send("HeapProfiler.collectGarbage")
                metrics[prefix+"js_MiB"] = cdp.send("Runtime.getHeapUsage")["usedSize"]/MIB
            for key, value in memory_snapshot(processes, pid).items():
                metrics[prefix+key] = value

        def sample(prefix):
            before = cpu_times()
            start = time.perf_counter()
            page.wait_for_timeout(seconds*1000)
            after = cpu_times()
            elapsed = time.perf_counter() - start
            metrics[prefix+"seconds"] = elapsed
            for key, value in cpu_usage(before, after, pid, elapsed).items():
                metrics[prefix+key] = value

        metrics = page.evaluate("""() => ({
          load_ms:performance.getEntriesByType('navigation')[0].loadEventEnd,
          paint_ms:performance.getEntriesByName('first-contentful-paint')[0].startTime,
          dom_elements:document.querySelectorAll('*').length,
          animations:document.getAnimations().filter(a=>a.playState==='running').length,
          canvas_px:[...document.querySelectorAll("canvas")].reduce((sum,c)=>sum+c.width*c.height,0)
        })""")
        # Count unique files requested at entry, before interacting. Static bytes, without HTTP compression.
        loaded = [file for key, file, _ in site_files(path) if SITE + key in requested]
        metrics["startup_bytes"] = sum(file.stat().st_size for file in loaded)
        metrics["startup_images"] = sum(file.suffix == ".webp" for file in loaded)
        memory()
        sample("idle_")
        if mode == "analysis":
            metrics.update(measure_analysis(page, lambda: cpu_times()[pid]))
            memory("analysis_", live=True)
        elif mode != "home":
            if mode in ("endless", "frontline"):
                if mode == "endless":
                    page.click('[data-recruit="tank_120mm"]')
                page.click("#expFight")
                pause = page.locator("#expPause")
            else:
                if mode not in SALVO_VIEWS and mode not in FRONT_VIEWS and mode != "field":
                    page.fill("#sbSeed" if sandbox else "#seed", "1928")
                page.click("#sbRun" if sandbox else "#btnStart")
                pause = page.locator("#sbRun" if sandbox else "#btnPause")
            assert pause.is_visible() and pause.inner_text().strip().startswith("暂停")
            sample("play_")
            if sandbox:
                metrics["played_steps"] = int(page.locator("#sbStepCount").inner_text())
            elif mode in ("endless", "frontline"):
                metrics["played_steps"] = int(page.locator("#expCounter").text_content().split("/")[0])
            else:
                metrics["played_steps"] = int(page.locator("#reviewIndex").text_content().split("/")[0])
                metrics["play_canvas_px"] = page.locator("#vfxCanvas").evaluate("c=>c.width*c.height")
            if lite:
                assert page.locator(".sb-fx *,.float-text").count() == 0
                if mode == "arena":
                    assert metrics["play_canvas_px"] == 0
            memory("play_live_", live=True)
            if pause.is_visible() and pause.inner_text().strip().startswith("暂停"):
                pause.click()
                if mode == "arena":
                    metrics["pause_canvas_px"] = page.locator("#vfxCanvas").evaluate("c=>c.width*c.height")
            else:
                print("Match finished inside the measurement interval. Use fewer seconds for playback CPU.")
            # Give older builds the same time to finish their projectiles before sampling memory.
            page.wait_for_timeout(550 if sandbox or mode in ("endless", "frontline") else 2600)
            memory("paused_")
        assert not errors, errors
        return browser.version, {k:round(v,3) for k,v in metrics.items() if v is not None}
    finally:
        browser.close()


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--page", type=Path, default=Path(__file__).resolve().parents[1]/"index.html")
    cli.add_argument("--compare", type=Path, help="Compare with a trusted local HTML file, alternating which build runs first")
    cli.add_argument("--modes", nargs="+", choices=("home", "arena", *ARENA_SCENES, "graph", "text", "market", "analysis", "endless", "field", *sorted(FRONT_VIEWS), *SALVO_VIEWS, *STRESS_VIEWS, *LITE_VIEWS),
                     default=["home", "graph", "text"],
                     help="arena-mobile plays harbor at 390x740, arena-duel plays 2v2, arena-tank plays tank_vs_mythos, "
                          "arena-heavy plays heavy_firepower, "
                          "frontline and rescue play the wave 5 rescue via quick combat and the board respectively, rescue-text switches the board to text, endless and field recruit the tank on wave 3, field takes the second route on the board, salvo/salvo-text target I5, -lite disables motion, market opens the night market at 390x740, analysis runs 1,500 games per batch, graph40/text40 use 40 units at 8x")
    cli.add_argument("--samples", type=int, default=3)
    cli.add_argument("--seconds", type=float, default=4.0)
    cli.add_argument("--output", type=Path)
    args = cli.parse_args()
    if args.samples < 1 or args.seconds < 1:
        cli.error("Use at least one sample and one second per interval")
    builds = [("current", args.page.resolve())]
    if args.compare:
        builds.insert(0, ("before", args.compare.resolve()))
    stress = any(mode in STRESS_VIEWS for mode in args.modes)
    if stress and args.output and args.output.resolve() == FULL_ROSTER:
        cli.error("Choose a separate output file to preserve the 40-unit layout")
    endless = any(LITE_VIEWS.get(mode, mode) in ("endless", "field") for mode in args.modes)
    if endless and args.output and args.output.resolve() == ENDLESS_CAMP:
        cli.error("Choose a separate output file to preserve the endless save")
    front = any(LITE_VIEWS.get(mode, mode) in FRONT_VIEWS for mode in args.modes)
    if front and args.output and args.output.resolve() == FRONT_CAMP:
        cli.error("Choose a separate output file to preserve the frontline save")
    reports = {}
    for name, path in builds:
        if args.output and any(file.resolve() == args.output.resolve() for _, file, _ in site_files(path)):
            cli.error("Choose a separate output file for the measurements")
        reports[name] = {"bytes": path.stat().st_size, "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                         "assets": assets(path),
                         "os": platform.system(), "interval_s": args.seconds,
                         "viewports": {mode: "%dx%d @1x" % VIEWPORTS.get(mode, DESKTOP) for mode in args.modes},
                         "trials": {mode: [] for mode in args.modes}}
        if endless:
            reports[name]["endless_sha256"] = hashlib.sha256(ENDLESS_CAMP.read_bytes()).hexdigest()
        if front:
            reports[name]["frontline_sha256"] = hashlib.sha256(FRONT_CAMP.read_bytes()).hexdigest()
        if stress:
            reports[name]["roster_sha256"] = hashlib.sha256(FULL_ROSTER.read_bytes()).hexdigest()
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
        if endless and report["endless_sha256"] != hashlib.sha256(ENDLESS_CAMP.read_bytes()).hexdigest():
            raise RuntimeError("The endless camp save changed during the benchmark")
        if front and report["frontline_sha256"] != hashlib.sha256(FRONT_CAMP.read_bytes()).hexdigest():
            raise RuntimeError("The frontline camp save changed during the benchmark")
        if stress and report["roster_sha256"] != hashlib.sha256(FULL_ROSTER.read_bytes()).hexdigest():
            raise RuntimeError("The 40-unit layout changed during the benchmark")
        if report["sha256"] != hashlib.sha256(path.read_bytes()).hexdigest() or report["assets"] != assets(path):
            raise RuntimeError(f"{path} or its assets changed while the benchmark was running")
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
