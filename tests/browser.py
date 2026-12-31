"""Optional end-to-end tests. Install Python Playwright and Chromium, then run this file."""
import json
import os
import shutil
import unittest
from pathlib import Path
from playwright.sync_api import sync_playwright
from static_site import serve_local

ROOT = Path(__file__).resolve().parents[1]
INDEX = Path(os.environ.get("ARENA_HTML", ROOT / "index.html")).resolve()


class BrowserCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.play = sync_playwright().start()
        cls.browser = cls.play.chromium.launch(executable_path=shutil.which("chromium"))

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.play.stop()

    def setUp(self):
        self.errors = []
        self.context = self.browser.new_context(viewport={"width": 1366, "height": 860}, locale="zh-CN")
        self.context.on("page", lambda p: p.on("pageerror", lambda e: self.errors.append(str(e))))
        # Real origin for storage, served from disk. External requests fail the test.
        serve_local(self.context, INDEX, self.errors)
        self.context.set_default_timeout(2500)
        # Cold Chromium starts and the disk-backed route can take longer on busy CI.
        self.context.set_default_navigation_timeout(15000)
        self.p = self.context.new_page()
        self.p.goto("http://localhost/")

    def tearDown(self):
        self.context.close()
        self.assertEqual(self.errors, [])

    def text(self, selector):
        return self.p.locator(selector).inner_text()

class ArenaTests(BrowserCase):
    def test_teams_remain_side_by_side(self):
        p = self.p
        for width in (320, 360, 390, 600, 768, 960, 1024, 1280, 1440, 1920):
            with self.subTest(width=width):
                p.set_viewport_size({"width": width, "height": 850})
                red, blue = [p.locator(f"#{team}Cards").bounding_box() for team in ("red", "blue")]
                self.assertLessEqual(red["x"] + red["width"], blue["x"] + 1)
                self.assertLess(blue["y"], 540)
                self.assertLessEqual(p.evaluate("document.documentElement.scrollWidth"), width)
                self.assertEqual(p.locator(".unit-card").count(), 6)

    def test_pause_and_reset_cancel_pending_actions(self):
        p = self.p
        p.emulate_media(reduced_motion="no-preference")
        p.fill("#seed", "47")
        p.click("#btnStart")
        # Pause in the middle of an actual hit, including its transient label.
        p.wait_for_function("""() => {
          if (!vfxCanvas.width || !document.querySelector('.float-text')) return false;
          btnPause.click();
          return true;
        }""")
        self.assertEqual(p.evaluate("vfxCanvas.width*vfxCanvas.height"),0)
        self.assertEqual(p.locator(".float-text,.hit-flash,.recoil-hit,.lunge-left,.lunge-right").count(),0)
        view = lambda: [self.text(s) for s in ("#hudRound", "#diceReadout", "#redCards", "#blueCards", "#logBody")]
        frozen = view()
        p.wait_for_timeout(950)
        self.assertEqual(view(), frozen)
        p.click("#btnReset")
        self.assertEqual(self.text("#hudRound"), "00")
        p.wait_for_timeout(950)
        self.assertEqual(self.text("#diceReadout"), "--")
        self.assertEqual(p.locator(".is-acting,.is-targeted,.is-dead").count(), 0)
        self.assertTrue(p.is_enabled("#btnStart"))

    def test_step_replay_and_log_export(self):
        p = self.p
        self.assertEqual(p.locator("#btnStep").count(), 1)
        p.fill("#seed", "0")
        p.click("#btnStep")
        first = self.text("#diceReadout")
        self.assertNotEqual(first, "--")
        self.assertTrue(p.is_disabled("#redTactic"))
        self.assertTrue(p.is_disabled('[data-dist="far"]'))
        self.assertEqual(p.locator(".init-token.active").count(), 1)
        p.click("#btnFinish")
        outcome = self.text("#victoryText")
        self.assertTrue(outcome)
        record = self.text("#logBody")
        p.click("#btnSound")
        p.click('[data-speed="4"]')
        p.click("#btnReplay")
        self.assertEqual(self.text("#diceReadout"), first)
        p.click("#btnFinish")
        self.assertEqual(self.text("#logBody"), record)
        self.assertEqual(self.text("#victoryText"), outcome)
        with p.expect_download() as download:
            p.click("#btnExportLog")
        report = download.value.path().read_text(encoding="utf-8-sig")
        self.assertIn(outcome, report)
        self.assertIn("种子", report)
        p.locator("[data-edit]").first.click()
        p.fill("#ufName", "复活测试")
        p.click("#ufSubmitBtn")
        self.assertEqual(p.locator(".is-dead").count(), 0)
        self.assertFalse(p.is_visible("#victoryBanner"))
        self.assertEqual(self.text("#hudRound"), "00")

    def test_analyse_without_mutation_and_replay(self):
        p = self.p
        self.assertEqual(p.locator("#btnAnalysis").count(), 1)
        p.fill("#seed","77")
        p.select_option("#redTactic", "weakest")
        p.click("#btnAnalysis")
        p.select_option("#sampleSize", "100")
        p.click("#runAnalysis")
        p.wait_for_selector("[data-sample-seed]")
        self.assertEqual(p.locator("[data-result-distance]").count(), 3)
        self.assertEqual(self.text("#hudRound"), "00")
        self.assertEqual(p.locator(".is-dead").count(), 0)
        p.click('[data-result-distance="far"]')
        replay = p.locator("[data-sample-seed]").first
        winner = replay.get_attribute("data-winner")
        replay.click()
        self.assertEqual(p.get_attribute('[data-dist="far"]', "aria-pressed"), "true")
        p.click("#btnFinish")
        self.assertIn({"red":"红方", "blue":"蓝方","draw":"平局"}[winner], self.text("#victoryText"))

    def test_archive_survives_reload_and_rejects_malformed_file(self):
        p = self.p
        self.assertEqual(p.locator("#btnArchive").count(), 1)
        p.fill("#seed","0")
        p.click('[data-dist="mid"]')
        p.select_option("#blueTactic","fastest")
        p.click("#btnArchive")
        p.fill("#setupName", "审判日")
        p.click("#saveSetup")
        with p.expect_download() as download:
            p.click("#exportSetup")
        config = json.loads(download.value.path().read_text(encoding="utf-8-sig"))
        self.assertEqual(config["seed"], 0)
        self.assertEqual(len(config["units"]), 6)
        self.assertNotIn("alive", config["units"][0])
        p.reload()
        p.click("#btnArchive")
        p.click("[data-load-setup]")
        self.assertEqual(p.input_value("#blueTactic"), "fastest")
        self.assertEqual(p.input_value("#seed"), "0")
        self.assertEqual(p.get_attribute('[data-dist="mid"]',"aria-pressed"), "true")
        p.click("#btnArchive")
        def upload(data):
            p.set_input_files("#importSetup", {
                "name": "lineup.json", "mimeType": "application/json",
                "buffer": json.dumps(data).encode(),
            })
        config["units"][0]["skill"] = -1
        upload(config)
        p.wait_for_selector("#archiveMsg.hint-err")
        self.assertEqual(p.locator(".unit-card").count(),6)
        config["units"][0].update(name="海外调查员",skill=60)
        upload(config)
        p.wait_for_selector("#archiveDialog", state="hidden")
        self.assertIn("海外调查员",self.text("#redCards"))

    def test_deploy_and_validate_custom_weapon(self):
        p = self.p
        self.assertEqual(p.locator("#btnNewUnit").count(), 1)
        p.click("#btnNewUnit")
        p.fill("#ufName", "巡夜人")
        p.select_option("#ufTeam", "blue")
        p.select_option("#ufWeaponCat", "__CUSTOM__")
        p.fill("#cwName", "失落的符文")
        p.fill("#cwExpr", "2D0")
        p.click("#ufSubmitBtn")
        self.assertTrue(p.is_visible("#unitDialog"))
        p.fill("#cwExpr","2D6+DB/1D6/1D3")
        self.assertEqual(p.locator("#cwMalfunction").count(), 1)
        p.fill("#cwMalfunction","101")
        p.click("#ufSubmitBtn")
        self.assertTrue(p.is_visible("#unitDialog"))
        p.fill("#cwMalfunction", "97")
        p.click("#ufSubmitBtn")
        self.assertEqual(p.locator("#blueCards .unit-card").count(),4)
        p.locator("#blueCards [data-edit]").last.click()
        self.assertEqual(p.input_value("#cwMalfunction"), "97")
        self.assertEqual(p.input_value("#cwExpr"), "2D6+DB/1D6/1D3")
        p.keyboard.press("Escape")
        p.click('[data-dist="far"]')
        self.assertIn("1D3",self.text("#blueCards"))
        p.locator("#blueCards [data-remove]").last.click()
        self.assertEqual(p.locator("#blueCards .unit-card").count(),3)

    def test_imported_fields_are_only_text(self):
        p = self.p
        p.click("#btnOpenData")
        w = {"name":"测试信号枪","damage":"2D6","impale":"<b>test</b>","ammo":"6"}
        p.fill("#jsonPasteArea", json.dumps([w]))
        p.click("#btnParsePaste")
        p.keyboard.press("Escape")
        p.click("#btnNewUnit")
        p.fill("#ufName","测试员")
        p.select_option("#ufWeaponSelect","0")
        p.click("#ufSubmitBtn")
        self.assertIn("测试信号枪",self.text("#redCards"))
        self.assertEqual(p.locator(".unit-card b", has_text="test").count(),0)


    def test_repeat_analysis_refreshes_same_seed_and_can_cancel(self):
        p = self.p
        p.select_option("#scenario","duel")
        p.fill("#seed", "12345")
        p.click("#btnAnalysis")
        for count in (100,500):
            p.select_option("#sampleSize",str(count))
            p.click("#runAnalysis")
            p.wait_for_selector("#labResults")
            for button in p.locator("[data-result-distance]").all():
                import re
                matches = re.findall(r"(\d+) 场",button.get_attribute("aria-label"))
                self.assertEqual(sum(map(int,matches)),count)
        p.select_option("#sampleSize","1000")
        p.evaluate("document.querySelector('#runAnalysis').click(); document.querySelector('#runAnalysis').click()")
        p.wait_for_timeout(300)
        self.assertTrue(p.is_enabled("#sampleSize"))
        self.assertFalse(p.is_visible("#labResults"))
        self.assertEqual(self.text("#hudRound"),"00")

    def test_presets_and_duplicate_names_after_removal(self):
        p = self.p
        for key,red,blue in [("cultist_chaos",3,3),("tank_vs_mythos",1,3),("swat_ak_vs_shoggoth",6,1),("duel",2,2),("default",3,3)]:
            p.select_option("#scenario",key)
            self.assertEqual(p.locator("#redCards .unit-card").count(),red)
            self.assertEqual(p.locator("#blueCards .unit-card").count(),blue)
            p.click("#btnFinish")
            self.assertTrue(p.is_visible("#victoryBanner"))
        p.click("#btnAddRed")
        p.locator("[data-preset]").first.click(click_count=2)
        p.keyboard.press("Escape")
        p.locator("#redCards [data-remove]").first.click()
        p.click("#btnAddRed")
        p.locator("[data-preset]").first.click()
        p.keyboard.press("Escape")
        names = p.locator("#redCards .card-name").all_text_contents()
        self.assertEqual(len(names),5)
        self.assertEqual(len(set(names)),5)
        self.assertFalse(p.is_visible("#victoryBanner"))

    def test_opening_is_competitive_and_classic_tank_is_unchanged(self):
        p = self.p
        self.assertEqual(p.input_value("#scenario"), "harbor")
        self.assertIn("受损装甲车",self.text("#redCards"))
        p.fill("#seed", "12345")
        p.click("#btnAnalysis")
        p.select_option("#sampleSize","500")
        p.click("#runAnalysis")
        p.wait_for_selector("#labResults")
        for row in p.locator(".rates").all():
            for side in ["red","blue"]:
                rate = float(row.locator("." + side).inner_text().strip("%"))
                self.assertGreater(rate,30)
                self.assertLess(rate,70)
        p.keyboard.press("Escape")
        p.select_option("#scenario","default")
        tank = p.locator("#redCards .unit-card").last
        self.assertIn("120mm坦克炮装甲车",tank.inner_text())
        self.assertEqual(tank.locator(".hp-text").inner_text(), "80 / 80")
        self.assertIn("75%",tank.inner_text())
        self.assertIn("15D10",tank.inner_text())

    def test_invalid_library_is_atomic_and_source_switch_keeps_existing_weapon(self):
        p = self.p
        p.click("#btnOpenData")
        p.fill("#jsonPasteArea",json.dumps([{"name":"虚构武器","damage":"2D6"}, {"name":"损坏数据","damage":"1D0"}]))
        p.click("#btnParsePaste")
        self.assertTrue(p.is_visible("#dataOpMsg.hint-err"))
        self.assertEqual(p.locator("#dataTableBody tr").count(),104)
        p.fill("#jsonPasteArea",json.dumps([{"name":"同名武器","damage":"2D6","malfunction":"91","ammo":13}]))
        p.click("#btnParsePaste")
        p.keyboard.press("Escape")
        p.click("#btnNewUnit")
        p.fill("#ufName","外部装备")
        p.click("#ufSubmitBtn")
        p.click("#btnOpenData")
        p.click("#btnUseDriveNative")
        p.keyboard.press("Escape")
        p.locator("#redCards [data-edit]").last.click()
        p.fill("#ufHp","80")
        p.click("#ufSubmitBtn")
        p.click("#btnArchive")
        with p.expect_download() as saved:
            p.click("#exportSetup")
        u = json.loads(saved.value.path().read_text())["units"][-1]
        self.assertEqual(u["weapon"]["name"],"同名武器")
        self.assertEqual(u["weapon"]["malfunction"],"91")
        self.assertEqual(u["maxHp"],80)

    def test_blocked_storage_does_not_prevent_file_export_or_battle(self):
        p = self.p
        p.add_init_script("Object.defineProperty(window,'localStorage',{get(){throw new Error('denied')}})")
        p.reload()
        p.click("#btnArchive")
        p.click("#saveSetup")
        self.assertTrue(p.is_visible("#archiveMsg.hint-err"))
        with p.expect_download() as saved:
            p.click("#exportSetup")
        self.assertEqual(len(json.loads(saved.value.path().read_text())["units"]),6)
        p.keyboard.press("Escape")
        p.click("#btnFinish")
        self.assertTrue(p.is_visible("#victoryBanner"))


    def test_rewind_rebuilds_the_exact_step_and_resumes_to_identical_result(self):
        p = self.p
        p.fill("#seed","12345")
        p.click("#btnStep")
        def combat_values():
            return (self.text("#hudRound"), self.text("#diceReadout"),
                    p.locator(".hp-text,.san-text,.ammo-readout,.damage-count,.tag-list").all_text_contents(),
                    self.text("#logBody"))
        first = combat_values()
        p.click("#btnStep")
        second = combat_values()
        self.assertNotEqual(first,second)
        p.click("#btnFinish")
        last = combat_values()
        conclusion = self.text("#victoryText")
        self.assertTrue(p.is_visible("#reviewStep"))
        p.locator("#reviewStep").focus()
        p.keyboard.press("Home")
        self.assertEqual(combat_values(),first)
        self.assertFalse(p.is_visible("#victoryBanner"))
        self.assertTrue(p.is_disabled("#redTactic"))
        self.assertTrue(p.is_enabled("#btnStep"))
        p.click("#nextReview")
        self.assertEqual(combat_values(),second)
        p.click("#prevReview")
        self.assertEqual(combat_values(),first)
        p.click("#btnFinish")
        self.assertEqual(self.text("#victoryText"),conclusion)
        self.assertEqual(combat_values(),last)
        p.click("#btnReset")
        self.assertFalse(p.is_visible("#reviewStep"))

    def test_live_gauge_and_reset(self):
        p = self.p
        p.fill("#seed","12345")
        p.click("#btnStep")
        self.assertEqual(self.text("#diceReadout"),"77")
        self.assertTrue(p.is_visible("#gauge"))
        self.assertIn("困难 ≤30",p.get_attribute(".scope","aria-label"))
        self.assertIn("极难 ≤12",p.get_attribute(".scope","aria-label"))
        self.assertIn("77",p.get_attribute(".scope","aria-label"))
        p.click("#btnReset")
        self.assertFalse(p.is_visible("#gauge"))
        self.assertNotIn("77",p.get_attribute(".scope","aria-label"))

    def test_incomplete_teams_and_seed_validation(self):
        p = self.p
        p.fill("#seed","4294967296")
        p.click("#btnStart")
        self.assertTrue(p.is_visible("#notice"))
        self.assertFalse(p.is_visible("#btnPause"))
        p.fill("#seed","4294967295")
        for _ in range(3):
            p.locator("#redCards [data-remove]").first.click()
        for button in ["#btnStart", "#btnStep", "#btnFinish", "#btnAnalysis"]:
            self.assertTrue(p.is_disabled(button))
        p.locator("#redCards .empty-slot").click()
        p.locator("[data-preset]").first.click()
        p.keyboard.press("Escape")
        p.click("#btnFinish")
        self.assertTrue(p.is_visible("#victoryBanner"))

    def test_mobile_unit_cards_keep_the_rows_aligned(self):
        p = self.p
        for width in (320,390,540,640):
            p.set_viewport_size({"width":width,"height":820})
            for index in range(3):
                red = p.locator("#redCards .unit-card").nth(index).bounding_box()
                blue = p.locator("#blueCards .unit-card").nth(index).bounding_box()
                self.assertAlmostEqual(red["y"],blue["y"],delta=1)
                self.assertAlmostEqual(red["height"],blue["height"],delta=1)


    def test_lopsided_scenario_keeps_both_teams_in_view_on_desktop(self):
        p = self.p
        p.select_option("#scenario","swat_ak_vs_shoggoth")
        for width in (981,1024,1100,1170,1171,1230,1250,1280,1440,1920):
            p.set_viewport_size({"width":width,"height":850})
            red = p.locator("#redCards").bounding_box()
            blue = p.locator("#blueCards").bounding_box()
            self.assertLess(red["y"] + red["height"],780)
            self.assertAlmostEqual(red["height"],blue["height"],delta=25)
            self.assertEqual(p.locator("#redCards .unit-card").count(),6)
            self.assertTrue(p.locator("#redCards .unit-card").evaluate_all(
                "(cards)=>cards.every(c=>c.clientWidth>=c.scrollWidth - 1)"))
        # An extreme opening volley can end this scenario in a single step.
        p.fill("#seed","0")
        p.click("#btnStep")
        self.assertTrue(p.is_visible(".unit-card.is-acting"))
        self.assertFalse(p.is_visible("#victoryBanner"))

    def test_one_step_victory_clears_active_highlights(self):
        p = self.p
        p.select_option("#scenario","swat_ak_vs_shoggoth")
        p.fill("#seed","10")
        p.click("#btnStep")
        self.assertTrue(p.is_visible("#victoryBanner"))
        self.assertIn("红方", self.text("#victoryText"))
        self.assertEqual(p.locator(".unit-card.is-acting,.unit-card.is-targeted").count(),0)
        self.assertTrue(p.is_visible("#blueCards .unit-card.is-dead"))
        self.assertTrue(p.is_enabled("#btnExpedition"))

    def test_analysis_can_compare_different_lineups_at_same_seed_and_export(self):
        p = self.p
        p.fill("#seed","12345")
        p.select_option("#scenario","duel")
        p.click("#btnAnalysis")
        p.select_option("#sampleSize","100")
        p.click("#runAnalysis")
        p.wait_for_selector("#labResults")
        self.assertTrue(p.is_visible("#pinBaseline"))
        p.click("#pinBaseline")
        p.keyboard.press("Escape")
        p.select_option("#scenario","tank_vs_mythos")
        p.fill("#seed","0")
        p.click("#btnAnalysis")
        self.assertIn("迷雾巷战",self.text("#baselineInfo"))
        p.select_option("#sampleSize","500")
        p.click("#runAnalysis")
        # This comparison runs 3,000 battles in animation-frame slices on the UI thread.
        p.wait_for_selector("#labResults",timeout=12000)
        self.assertEqual(p.locator(".baseline-diff").count(),3)
        with p.expect_download() as saved:
            p.click("#exportAnalysis")
        data = json.loads(saved.value.path().read_text())
        self.assertEqual(data["current"]["setup"]["seed"],0)
        self.assertEqual(data["baseline"]["setup"]["seed"],0)
        self.assertEqual(data["current"]["setup"]["name"],"装甲车对抗神话小队")
        self.assertEqual(data["baseline"]["setup"]["name"],"迷雾巷战")
        self.assertEqual(len(data["baseline"]["setup"]["units"]),4)
        for distance in ["near","mid","far"]:
            current = data["current"]["results"][distance]
            baseline = data["baseline"]["results"][distance]
            self.assertEqual(current["total"],500)
            self.assertEqual(baseline["total"],500)
            delta = round((current["red"] - baseline["red"])/5,1)
            visible = self.text(f'[data-result-distance="{distance}"] .baseline-diff')
            self.assertIn(f"{delta:+.1f}",visible)
        p.click("#clearBaseline")
        self.assertFalse(p.is_visible("#baselineInfo"))
        self.assertEqual(p.locator(".baseline-diff").count(),0)
        p.keyboard.press("Escape")
        self.assertEqual(self.text("#hudRound"),"00")
        self.assertEqual(p.locator(".unit-card").count(),4)

    def test_audio_unavailable_keeps_playback_working(self):
        p = self.p
        p.add_init_script("window.AudioContext = class { constructor() { throw new Error('unavailable') } }")
        p.reload()
        p.fill("#seed","12345")
        p.click('[data-speed="4"]')
        p.click("#btnStart")
        p.wait_for_timeout(550)
        self.assertNotEqual(self.text("#hudRound"),"00")
        p.click("#btnFinish")
        self.assertTrue(p.is_visible("#victoryBanner"))

    def test_editing_an_imported_custom_weapon_keeps_extra_fields(self):
        p = self.p
        p.click("#btnArchive")
        with p.expect_download() as saved:
            p.click("#exportSetup")
        setup = json.loads(saved.value.path().read_text())
        weapon = {"name":"古老咒火", "type":"自定义", "damage":"1D4+燃烧",
                  "dmg_expr":"1D4", "impale":"×", "ammo":3, "malfunction":92,
                  "attacks":"1", "era":"远古", "note":"不损失自定义字段"}
        setup["units"][0]["weapon"] = weapon
        p.set_input_files("#importSetup", {
            "name":"custom.json", "mimeType":"application/json",
            "buffer":json.dumps(setup).encode(),
        })
        p.wait_for_selector("#archiveDialog", state="hidden")
        for name in ("咒火使者", "新名"):
            p.locator("#redCards [data-edit]").first.click()
            p.fill("#ufName", name)
            if name == "新名":
                p.fill("#cwName", "新咒火")
                weapon["name"] = "新咒火"
            p.click("#ufSubmitBtn")
            p.click("#btnArchive")
            with p.expect_download() as saved:
                p.click("#exportSetup")
            unit = json.loads(saved.value.path().read_text())["units"][0]
            self.assertEqual(unit["name"], name)
            self.assertEqual(unit["weapon"], weapon)
            p.keyboard.press("Escape")

    def test_keyboard_can_scrub_continuously_with_filter_preserved(self):
        p = self.p
        p.fill("#seed", "12345")
        p.click("#btnFinish")
        p.select_option("#logFilter", "key")
        slider = p.locator("#reviewStep")
        slider.focus()
        for key, value in [("Home","1"), ("ArrowRight","2"), ("ArrowRight","3"), ("ArrowLeft","2")]:
            p.keyboard.press(key)
            self.assertEqual(slider.input_value(), value)
            self.assertTrue(slider.evaluate("el => el === document.activeElement"))
            self.assertEqual(p.input_value("#logFilter"),"key")
        p.keyboard.press("End")
        self.assertTrue(p.is_visible("#victoryBanner"))

    def test_auto_pause_resume_matches_fast_forward(self):
        p = self.p
        p.fill("#seed", "12345")
        p.select_option("#scenario","duel")
        p.click("#btnFinish")
        battle = self.text("#logBody")
        p.click("#btnReset")
        p.click('[data-speed="4"]')
        p.click("#btnStart")
        p.wait_for_selector("#gauge")
        p.click("#btnPause")
        paused = self.text("#logBody")
        p.wait_for_timeout(500)
        self.assertEqual(self.text("#logBody"), paused)
        p.click("#btnPause")
        p.wait_for_selector("#victoryBanner", timeout=12000)
        self.assertEqual(self.text("#logBody"),battle)

    def test_blocked_hit_and_full_log_survive_clearing_the_view(self):
        p = self.p
        p.fill("#seed", "47")
        for _ in range(3):
            p.click("#btnStep")
        log = self.text("#logBody")
        self.assertIn("各发原伤 [6、3]",log)
        self.assertIn("护甲抵挡",log)
        self.assertNotIn("-0 HP",log)
        self.assertIn("[5+4+5+1]",log)
        p.click("#btnClearLog")
        self.assertEqual(p.locator(".log-line").count(),0)
        with p.expect_download() as saved:
            p.click("#btnExportLog")
        self.assertIn("各发原伤 [6、3]",saved.value.path().read_text())

    def test_large_draw_keeps_full_log_and_limits_canvas_allocation(self):
        p = self.p
        p.set_default_timeout(9000)
        p.click("#btnArchive")
        with p.expect_download() as saved:
            p.click("#exportSetup")
        setup = json.loads(saved.value.path().read_text())
        setup["seed"] = 7
        setup["units"] = [
            dict(setup["units"][0], team="blue" if i == 39 else "red",
                 name=f"守卫 {i}", maxHp=9999, armor=999, skill=99,
                 weapon={"name":"试验武器", "attacks":"1(3)", "damage":"1"})
            for i in range(40)
        ]
        p.set_input_files("#importSetup", {
            "name":"limit.json", "mimeType":"application/json",
            "buffer":json.dumps(setup).encode(),
        })
        p.wait_for_selector("#archiveDialog",state="hidden")
        self.assertEqual(p.locator(".unit-card").count(),40)
        p.click("#btnNewUnit")
        self.assertTrue(p.is_visible("#notice"))
        self.assertFalse(p.is_visible("#unitDialog"))
        p.click("#btnFinish")
        self.assertIn("平局",self.text("#victoryText"))
        self.assertEqual(self.text("#hudRound"),"100")
        self.assertEqual(p.locator(".log-line").count(),450)
        with p.expect_download() as dl:
            p.click("#btnExportLog")
        report = dl.value.path().read_text()
        self.assertGreater(len(report.splitlines()),10000)
        self.assertIn("第 1 回合",report)
        self.assertIn("第 100 回合",report)
        p.set_viewport_size({"width":390,"height":820})
        p.wait_for_function("document.getElementById('vfxCanvas').clientWidth <= 390")
        extent = p.locator("#vfxCanvas").evaluate("c=>Math.max(c.width,c.height)")
        self.assertLessEqual(extent,8192)
        p.click("#btnReview")
        p.locator("#filmStep").press("Home")
        p.select_option("#filmFilter","all")
        self.assertEqual(p.locator("[data-film-step]").count(),40)
        p.click('[data-page="1"]')
        p.click('[data-film-step="41"]')
        self.assertEqual(p.input_value("#filmStep"),"41")
        p.locator("#filmStep").press("End")
        steps = int(p.get_attribute("#filmStep","max"))
        self.assertGreater(steps,10000)
        self.assertEqual(p.input_value("#filmStep"),str(steps))
        self.assertEqual(p.get_attribute(f'[data-film-step="{steps}"]',"aria-pressed"),"true")
        self.assertLessEqual(p.locator("[data-film-step]").count(),40)
        self.assertTrue(p.locator("#recordDialog").evaluate("d=>d.scrollWidth<=d.clientWidth+1"))
        p.click("#filmJump")
        self.assertEqual(self.text("#hudRound"),"100")
        self.assertIn("平局",self.text("#victoryText"))

    def test_select_custom_lineup_from_scenario_dropdown(self):
        p = self.p
        self.assertFalse(p.locator('#scenario option[value="custom"]').is_disabled())
        p.select_option("#scenario", "custom")
        self.assertEqual(p.input_value("#scenario"), "custom")
        self.assertEqual(p.locator("#redCards .unit-card").count(), 0)
        self.assertEqual(p.locator("#blueCards .unit-card").count(), 0)
        self.assertTrue(p.locator("#redCards .empty-slot").is_visible())
        self.assertTrue(p.locator("#blueCards .empty-slot").is_visible())
        self.assertTrue(p.is_disabled("#btnStart"))
        self.assertTrue(p.is_visible("#notice"))

        p.locator("#redCards .empty-slot").click()
        p.locator("[data-preset]").first.click()
        p.keyboard.press("Escape")
        self.assertEqual(p.locator("#redCards .unit-card").count(), 1)

        p.locator("#blueCards .empty-slot").click()
        p.click("#newForTeam")
        p.fill("#ufName", "自定义测试怪")
        p.fill("#ufHp", "300")
        p.click("#ufSubmitBtn")
        self.assertEqual(p.locator("#blueCards .unit-card").count(), 1)
        self.assertTrue(p.is_enabled("#btnStart"))

        p.click("#btnStep")
        self.assertTrue(p.is_disabled("#scenario"))
        self.assertIn("重置", p.get_attribute("#scenario", "title") or "")
        p.click("#btnReset")
        self.assertTrue(p.is_enabled("#scenario"))

        p.click("#btnFinish")
        self.assertTrue(p.is_visible("#victoryBanner"))

        p.click("#btnClearArena")
        self.assertEqual(self.text("#btnClearArena"), "再次点击确认清空")
        self.assertEqual(p.locator(".unit-card").count(), 2)
        p.click("#btnClearArena")
        self.assertEqual(p.locator(".unit-card").count(), 0)
        self.assertEqual(self.text("#btnClearArena"), "清空阵容")
        self.assertTrue(p.is_disabled("#btnClearArena"))

        p.select_option("#scenario", "duel")
        p.click("#btnClearArena")
        self.assertEqual(self.text("#btnClearArena"), "再次点击确认清空")
        p.select_option("#scenario", "harbor")
        self.assertEqual(self.text("#btnClearArena"), "清空阵容")

    def test_realtime_time_rng_varies_and_supports_rewind_and_replay(self):
        p = self.p
        self.assertEqual(p.input_value("#seed"), "")
        p.click("#btnFinish")
        self.assertTrue(p.is_visible("#victoryBanner"))
        first_log = self.text("#logBody")
        first_outcome = self.text("#victoryText")
        self.assertIn("实时随机", first_log)

        slider = p.locator("#reviewStep")
        slider.focus()
        p.keyboard.press("Home")
        self.assertFalse(p.is_visible("#victoryBanner"))
        p.click("#btnFinish")
        self.assertEqual(self.text("#logBody"), first_log)
        self.assertEqual(self.text("#victoryText"), first_outcome)

        p.click("#btnReplay")
        self.assertEqual(p.input_value("#seed"), "")
        p.click("#btnFinish")
        self.assertEqual(self.text("#logBody"), first_log)
        self.assertEqual(self.text("#victoryText"), first_outcome)

        p.click("#btnArchive")
        with p.expect_download() as saved:
            p.click("#exportSetup")
        config = json.loads(saved.value.path().read_text(encoding="utf-8-sig"))
        self.assertIsNone(config["seed"])
        p.keyboard.press("Escape")

        logs = {first_log}
        for _ in range(4):
            p.click("#btnReset")
            p.click("#btnFinish")
            logs.add(self.text("#logBody"))
        self.assertGreaterEqual(len(logs), 4)

        p.click("#btnReset")
        p.click("#rollSeed")
        s1 = p.input_value("#seed")
        p.click("#rollSeed")
        s2 = p.input_value("#seed")
        self.assertTrue(s1.isdigit() and s2.isdigit())
        self.assertNotEqual(s1, s2)

    def test_keyboard_shortcuts_turbo_speed_and_enhanced_summary(self):
        p = self.p
        p.fill("#seed", "1928")
        # While input has focus, letter/number shortcuts must not hijack typing or start battle.
        p.focus("#seed")
        p.keyboard.press("n")
        self.assertEqual(p.input_value("#seed"), "1928n")
        self.assertEqual(self.text("#hudStatus"), "待命")
        p.fill("#seed", "1928")
        p.evaluate("document.activeElement.blur()")

        # 8x turbo speed via shortcut + button state
        p.keyboard.press("8")
        self.assertEqual(p.get_attribute('[data-speed="8"]', "aria-pressed"), "true")
        self.assertEqual(p.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--speed-mult').trim()"), "8")
        p.keyboard.press("2")
        self.assertEqual(p.get_attribute('[data-speed="2"]', "aria-pressed"), "true")

        # Single-step (n), review backward/forward ([ / ]), sound toggle (m), finish (f)
        p.keyboard.press("n")
        p.keyboard.press("n")
        self.assertEqual(self.text("#reviewIndex"), "2 / 2")
        p.keyboard.press("[")
        self.assertEqual(self.text("#reviewIndex"), "1 / 2")
        p.keyboard.press("]")
        self.assertEqual(self.text("#reviewIndex"), "2 / 2")

        sound_before = p.get_attribute("#btnSound", "aria-pressed")
        p.keyboard.press("m")
        self.assertNotEqual(p.get_attribute("#btnSound", "aria-pressed"), sound_before)
        p.keyboard.press("m")
        self.assertEqual(p.get_attribute("#btnSound", "aria-pressed"), sound_before)

        # Space toggles play/pause when focus is not on an interactive button
        p.keyboard.press("Space")
        self.assertEqual(self.text("#hudStatus"), "交战")
        p.keyboard.press("Space")
        self.assertEqual(self.text("#hudStatus"), "暂停")

        # Finish (f) and inspect upgraded battle summary dialog
        p.keyboard.press("f")
        p.wait_for_selector("#victoryBanner", state="visible")
        p.click("#btnSummary")
        p.wait_for_selector("#summaryDialog[open]")
        self.assertEqual(p.locator("#scoreSummary .summary-card").count(), 2)
        self.assertEqual(p.locator("#scoreSummary .summary-highlights strong").count(), 4)
        self.assertEqual(p.locator("#scoreSummary .mvp-tag").count(), 1)
        self.assertGreaterEqual(p.locator('#scoreSummary th[scope="col"]').count(), 5)

        # While dialog is open, R shortcut must not reset the arena behind it
        p.keyboard.press("r")
        self.assertTrue(p.is_visible("#summaryDialog"))
        self.assertTrue(p.is_visible("#victoryBanner"))

        # Copy battle summary works cleanly with clipboard API
        copied = p.evaluate("""async () => {
            let text = '';
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true, value: { writeText: async v => { text = v; } }
            });
            document.querySelector('#btnCopySummary').click();
            await new Promise(r => setTimeout(r, 30));
            return text;
        }""")
        self.assertIn("克苏鲁电子斗蛐蛐 · 战绩明细", copied)
        self.assertIn("已复制战报摘要", self.text("#summaryMsg"))

        # Close summary dialog using declarative commandfor/command="close" button
        p.click('#summaryDialog [commandfor="summaryDialog"][command="close"]')
        p.wait_for_selector("#summaryDialog", state="hidden")
        p.wait_for_function("document.querySelector('#scoreSummary').childElementCount === 0")

        # Reset (r) works once dialog is closed
        p.evaluate("document.activeElement.blur()")
        p.keyboard.press("r")
        self.assertEqual(self.text("#hudStatus"), "待命")
        self.assertTrue(p.is_hidden("#victoryBanner"))

    def test_clone_unit_log_search_and_editor_firepower_preview(self):
        p = self.p
        # 1. One-click clone duplicates a unit with auto-deduped name on the same side
        before_red = p.locator("#redCards .unit-card").count()
        p.locator("#redCards [data-clone]").first.click()
        self.assertEqual(p.locator("#redCards .unit-card").count(), before_red + 1)
        self.assertIn("#2", self.text("#redCards"))
        self.assertEqual(p.input_value("#scenario"), "custom")

        # 2. Live firepower and CoC 7e threshold preview in unit editor
        p.click("#btnNewUnit")
        p.wait_for_selector("#unitDialog[open]")
        spec = self.text("#ufWeaponSpec .spec-calc")
        self.assertIn("3–13", spec)
        self.assertIn("均 8", spec)
        self.assertIn("贯穿均 21", spec)
        self.assertIn("极难 ≤13", spec)
        self.assertIn("困难 ≤32", spec)
        p.fill("#ufSkill", "45")
        spec_low = self.text("#ufWeaponSpec .spec-calc")
        self.assertIn("极难 ≤9", spec_low)
        self.assertIn("大失败 ≥96", spec_low)
        p.select_option("#ufWeaponSelect", "__CUSTOM__")
        p.fill("#cwExpr", "1D6+DB")
        p.select_option("#cwImpale", "×")
        p.fill("#ufDb", "+1D4")
        spec_custom = self.text("#ufWeaponSpec .spec-calc")
        self.assertIn("2–10", spec_custom)
        self.assertIn("均 6", spec_custom)
        self.assertIn("极难满伤 10", spec_custom)
        p.click('#unitDialog [commandfor="unitDialog"][command="close"]')
        p.wait_for_selector("#unitDialog", state="hidden")

        # 3. Live keyword search in battle log + preservation across review scrubbing
        p.select_option("#scenario", "harbor")
        p.fill("#seed", "1928")
        p.click("#btnFinish")
        total_lines = p.locator("#logBody .log-line").count()
        self.assertGreater(total_lines, 5)
        p.fill("#logSearch", "修格斯")
        filtered = p.locator("#logBody .log-line").count()
        self.assertGreater(filtered, 0)
        self.assertLess(filtered, total_lines)
        self.assertTrue(all("修格斯" in row for row in p.locator("#logBody .log-msg").all_inner_texts()))
        # Scrubbing preserves active logSearch
        p.click("#prevReview")
        self.assertEqual(p.input_value("#logSearch"), "修格斯")
        self.assertTrue(all("修格斯" in row for row in p.locator("#logBody .log-msg").all_inner_texts()))
        # Non-matching query displays empty notice cleanly
        p.fill("#logSearch", "不存在的神秘目标XYZ")
        self.assertEqual(p.locator("#logBody .log-line").count(), 0)
        self.assertIn("未找到匹配", self.text("#logBody .log-empty"))
        # Clearing restores full log lines
        p.fill("#logSearch", "")
        self.assertGreater(p.locator("#logBody .log-line").count(), filtered)


class ChronicleTests(BrowserCase):
    def setUp(self):
        super().setUp()
        self.p.set_default_timeout(4000)

    def export_replay(self):
        with self.p.expect_download() as saved:
            self.p.click("#filmExport")
        return json.loads(saved.value.path().read_text())

    def import_replay(self, data):
        self.p.set_input_files("#filmFile", {
            "name":"战局.json","mimeType":"application/json","buffer":json.dumps(data).encode()
        })

    def test_realtime_match_survives_export_refresh_and_import_as_a_playable_battle(self):
        p=self.p
        p.click("#btnFinish")
        log, result = self.text("#logBody"), self.text("#victoryText")
        self.assertEqual(p.locator("#btnReview").count(),1)
        p.click("#btnReview")
        self.assertTrue(p.is_visible("#lifeGraph"))
        file = self.export_replay()
        self.assertEqual(file["format"], "coc7e-arena-replay")
        self.assertIsNone(file["setup"]["seed"])
        self.assertTrue(len(file["draws"])>0)
        p.reload()
        p.select_option("#scenario","custom")
        p.click("#btnHistory")
        self.import_replay(file)
        p.wait_for_selector("#filmView")
        self.assertEqual(p.locator(".unit-card").count(),0)
        p.click("#filmStart")
        self.assertEqual(p.input_value("#seed"),"")
        self.assertEqual(p.locator(".unit-card").count(),6)
        self.assertEqual(int(p.get_attribute("#reviewStep","max")),file["result"]["steps"])
        p.click("#btnFinish")
        self.assertEqual(self.text("#victoryText"),result)
        self.assertEqual(self.text("#logBody"),log)
        p.click("#btnReplay")
        p.click("#btnFinish")
        self.assertEqual(self.text("#logBody"),log)
        p.click("#btnHistory")
        self.assertEqual(p.locator("#recentList [data-film]").count(),1)

    def test_replay_rejects_broken_draws_and_wrong_types_without_replacing_current_state(self):
        p=self.p
        p.click("#btnFinish")
        p.click("#btnReview")
        saved=self.export_replay()
        p.keyboard.press("Escape")
        p.select_option("#scenario","duel")
        p.fill("#seed","47")
        p.click("#btnHistory")
        for malformed in [saved["setup"], dict(saved,draws=saved["draws"][:-1]),
                          dict(saved,version=0), dict(saved,orders=[{"step":1,"actor":0,"target":0}])]:
            self.import_replay(malformed)
            p.wait_for_selector("#filmMessage.hint-err")
            self.assertFalse(p.is_visible("#filmView"))
            self.assertEqual(p.locator("#recentList [data-film]").count(),1)
        p.keyboard.press("Escape")
        self.assertEqual(p.input_value("#seed"),"47")
        self.assertEqual(p.input_value("#scenario"),"duel")
        self.assertEqual(p.locator(".unit-card").count(),4)
        self.assertEqual(self.text("#hudRound"),"00")

    def test_favorites_are_explicit_and_independent_from_lineup_storage(self):
        p=self.p
        p.fill("#seed","0")
        p.click("#btnArchive")
        p.click("#saveSetup")
        p.keyboard.press("Escape")
        p.click("#btnFinish")
        result=self.text("#victoryText")
        p.click("#btnReview")
        p.click("#filmStar")
        self.assertEqual(p.get_attribute("#filmStar","aria-pressed"),"true")
        p.reload()
        p.click("#btnHistory")
        self.assertEqual(p.locator("#recentList [data-film]").count(),0)
        p.click("#savedFilms [data-film]")
        exported=self.export_replay()
        self.assertEqual(exported["setup"]["seed"],0)
        self.assertIsNone(exported["draws"])
        p.click("#filmStar")
        p.click("#filmStart")
        p.click("#btnFinish")
        self.assertEqual(self.text("#victoryText"),result)
        p.reload()
        p.click("#btnHistory")
        self.assertEqual(p.locator("#savedFilms [data-film]").count(),0)
        p.keyboard.press("Escape")
        p.click("#btnArchive")
        self.assertEqual(p.locator("#savedSetups [data-load-setup]").count(),1)

    def test_chart_choices_and_changed_outcome_survive_replay_and_rewind(self):
        p=self.p
        p.fill("#seed","70")
        p.click("#btnFinish")
        original=self.text("#logBody")
        self.assertIn("蓝方获胜",self.text("#victoryText"))
        p.click("#btnReview")
        p.locator("#filmStep").focus()
        p.keyboard.press("Home")
        self.assertEqual(p.input_value("#filmStep"),"1")
        p.keyboard.press("End")
        self.assertEqual(p.input_value("#filmStep"),p.get_attribute("#filmStep","max"))
        p.click('[data-film-step="6"]')
        self.assertEqual(p.input_value("#filmStep"),"6")
        p.click('[data-target-slot="5"]')
        p.click("#tryTarget")
        self.assertIn("红方获胜",self.text("#changePanel"))
        branch=self.export_replay()
        self.assertEqual(branch["orders"],[{"step":6,"actor":2,"target":5}])
        self.assertEqual(self.text("#logBody"),original)
        p.click("#filmJump")
        self.assertEqual(p.input_value("#reviewStep"),"6")
        self.assertIn("改选",self.text("#logBody"))
        p.click("#btnFinish")
        changed=self.text("#logBody")
        self.assertIn("红方获胜",self.text("#victoryText"))
        p.locator("#reviewStep").focus()
        p.keyboard.press("Home")
        p.click("#btnFinish")
        self.assertEqual(self.text("#logBody"),changed)
        p.click("#btnReplay")
        p.click("#btnFinish")
        self.assertEqual(self.text("#logBody"),changed)
        p.reload()
        p.click("#btnHistory")
        self.import_replay(branch)
        p.click("#filmStart")
        p.click("#btnFinish")
        self.assertEqual(self.text("#logBody"),changed)

    def test_challenge_retry_hint_and_solved_state_do_not_disturb_the_arena(self):
        p=self.p
        p.select_option("#scenario","duel")
        p.click("#btnChallenges")
        self.assertEqual(p.locator("[data-mission]").count(),6)
        p.click('[data-mission="beacon"]')
        self.assertIn("红方",self.text("#missionGoal"))
        self.assertFalse(p.is_visible("#missionClue"))
        p.click("#hintToggle")
        self.assertTrue(p.is_visible("#missionClue"))
        p.click('[data-film-step="6"]')
        p.click('[data-target-slot="3"]')
        p.click("#tryTarget")
        self.assertIn("未达成",self.text("#changePanel"))
        p.click("#retryChange")
        p.click('[data-target-slot="5"]')
        p.click("#tryTarget")
        self.assertIn("挑战成功",self.text("#changePanel"))
        p.click("#nextMission")
        self.assertIn("长街伏击",self.text("#filmTitle"))
        p.keyboard.press("Escape")
        self.assertEqual(p.input_value("#scenario"),"duel")
        self.assertEqual(self.text("#hudRound"),"00")
        p.reload()
        p.click("#btnChallenges")
        self.assertIn("1 / 6",self.text("#missionCount"))
        self.assertIn("已通过",self.text('[data-mission="beacon"]'))


    def test_gallery_and_graph_fit_phone_and_desktop(self):
        p=self.p
        def check_layout():
            self.assertLessEqual(p.evaluate("document.documentElement.scrollWidth"),p.viewport_size["width"])
            self.assertTrue(p.locator("#recordDialog").evaluate("el=>el.scrollWidth<=el.clientWidth+1"))
        for width in (320,360,390,540,768,830,981,1280,1440):
            with self.subTest(width=width):
                if p.is_visible("#recordDialog"):
                    p.keyboard.press("Escape")
                p.set_viewport_size({"width":width,"height":820})
                p.click("#btnChallenges")
                check_layout()
                self.assertEqual(p.locator(".episode").count(),3)
                p.click('[data-mission="convoy"]')
                check_layout()
                plot = p.locator("#lifeGraph")
                self.assertGreater(plot.bounding_box()["width"],200)
                self.assertGreater(plot.bounding_box()["height"],60)
                plot.click(position={"x":plot.bounding_box()["width"]/2,"y":20})
                self.assertEqual(p.input_value("#filmStep"),"12")
                p.click('[data-film-step="4"]')
                p.click('[data-target-slot="5"]')
                p.click("#tryTarget")
                self.assertIn("挑战成功", self.text("#changePanel"))
                check_layout()
                p.click("#filmBack")
                p.click("#showHistory")
                check_layout()
                p.keyboard.press("Escape")


    def test_graph_alignment_and_survivor_comparison(self):
        p=self.p
        p.click("#btnChallenges")
        p.click('[data-mission="beacon"]')
        self.assertEqual(p.locator("#filmRail").count(),1)
        for width in (320,390,768,1440):
            p.set_viewport_size({"width":width,"height":840})
            for key in ("Home", "ArrowRight", "End"):
                p.locator("#filmStep").focus()
                p.keyboard.press(key)
                bar=p.locator("#filmStep").bounding_box()
                pos=int(p.input_value("#filmStep"))
                steps=int(p.get_attribute("#filmStep","max"))
                x=bar["x"]+8+(bar["width"]-16)*(pos-1)/(steps-1)
                self.assertAlmostEqual(p.locator("#graphCursor").bounding_box()["x"],x,delta=1)
        p.click('[data-film-step="6"]')
        p.click('[data-target-slot="5"]')
        p.click("#tryTarget")
        self.assertIn("受损装甲车",self.text("#fateList"))
        self.assertIn("特警",self.text("#fateList"))
        self.assertIn("生还",self.text("#fateList"))
        self.assertIn("修格斯",self.text("#fateList"))
        p.click("#retryChange")
        self.assertFalse(p.is_visible("#fateList"))


    def test_analysis_replay_does_not_inherit_orders_or_length_from_alternate_battle(self):
        p=self.p
        p.click("#btnChallenges")
        p.click('[data-mission="beacon"]')
        p.click('[data-target-slot="5"]')
        p.click("#tryTarget")
        p.click("#filmJump")
        p.click("#btnFinish")
        self.assertIn("红方获胜",self.text("#victoryText"))
        self.assertEqual(p.get_attribute("#reviewStep","max"),"12")
        p.click("#btnAnalysis")
        p.select_option("#sampleSize","100")
        p.click("#runAnalysis")
        p.click('[data-sample-seed="70"][data-winner="blue"]')
        self.assertFalse(p.is_visible("#reviewBar"))
        p.click("#btnFinish")
        self.assertIn("蓝方获胜",self.text("#victoryText"))
        self.assertEqual(p.get_attribute("#reviewStep","max"),"13")
        self.assertNotIn("改选",self.text("#logBody"))

    def test_entire_challenge_path_at_phone_size_with_a_custom_weapon_library(self):
        p=self.p
        p.set_viewport_size({"width":375,"height":812})
        p.click("#btnOpenData")
        p.fill("#jsonPasteArea",json.dumps([{"name":"AK-47","damage":"9999"}]))
        p.click("#btnParsePaste")
        p.keyboard.press("Escape")
        p.click("#btnChallenges")
        p.click('[data-mission="beacon"]')
        for step,slot in [(6,5),(13,2),(3,5),(4,5),(5,4),(13,6)]:
            p.click(f'[data-film-step="{step}"]')
            p.click(f'[data-target-slot="{slot}"]')
            p.click("#tryTarget")
            self.assertIn("挑战成功",self.text("#changeTitle"))
            p.click("#nextMission")
        self.assertIn("6 / 6",self.text("#missionCount"))
        self.assertEqual(p.locator("#missionList .cleared").count(),6)
        p.keyboard.press("Escape")
        self.assertEqual(self.text("#sourceBadgeText"),"1")
        self.assertEqual(p.input_value("#scenario"),"harbor")
        self.assertEqual(self.text("#hudRound"),"00")

    def test_no_browser_storage_keeps_challenges_and_replay_files_available(self):
        p=self.p
        p.add_init_script("Object.defineProperty(window,'localStorage',{get(){throw new Error('denied')}})")
        p.reload()
        p.click("#btnChallenges")
        p.click('[data-mission="beacon"]')
        p.click('[data-target-slot="5"]')
        p.click("#tryTarget")
        self.assertIn("挑战成功",self.text("#changePanel"))
        p.click("#filmStar")
        self.assertIn("无法保存", self.text("#filmMessage"))
        file=self.export_replay()
        self.assertEqual(file["result"]["winner"],"red")
        p.click("#filmBack")
        self.assertIn("1 / 6",self.text("#missionCount"))
        p.click("#showHistory")
        self.import_replay(file)
        p.click("#filmJump")
        p.click("#btnFinish")
        self.assertIn("红方获胜",self.text("#victoryText"))


    def test_phone_after_target_selection_shows_the_confirmation_button(self):
        p = self.p
        for width,height in [(390,844),(320,640)]:
            p.set_viewport_size({"width":width,"height":height})
            p.click("#btnChallenges")
            p.click('[data-mission="beacon"]')
            p.click('[data-target-slot="3"]')
            self.assertTrue(p.locator("#tryTarget").evaluate("""btn=>{
                const rect = btn.getBoundingClientRect();
                const bottom = document.getElementById('recordDialog').getBoundingClientRect().bottom;
                return rect.bottom <= bottom && rect.top > 0;
            }"""))
            p.keyboard.press("Escape")

    def test_progress_accumulates_across_two_open_tabs(self):
        earlier = self.p
        other = self.context.new_page()
        other.set_default_timeout(4000)
        other.goto("http://localhost/")
        for page,mission,step,slot in [(earlier,"beacon",6,5),(other,"passage",13,2)]:
            page.click("#btnChallenges")
            page.click(f'[data-mission="{mission}"]')
            page.click(f'[data-film-step="{step}"]')
            page.click(f'[data-target-slot="{slot}"]')
            page.click("#tryTarget")
            self.assertIn("挑战成功",page.inner_text("#changeTitle"))
            page.click("#filmBack")
        self.assertIn("2 / 6", self.text("#missionCount"))
        other.close()
        earlier.reload()
        earlier.click("#btnChallenges")
        self.assertIn("2 / 6", self.text("#missionCount"))


    def test_target_preview_uses_each_round_of_a_volley_and_agrees_with_the_result(self):
        p = self.p
        p.fill("#seed","47")
        p.click("#btnFinish")
        p.click("#btnReview")
        p.click('[data-film-step="1"]')
        self.assertIn("6、3",self.text("#shotDetail"))
        self.assertIn("60 → 57",self.text('[data-target-slot="5"]'))
        self.assertIn("13 → 4",self.text('[data-target-slot="3"]'))
        p.click('[data-target-slot="3"]')
        p.click("#tryTarget")
        self.assertIn("食尸鬼 损失 9 HP，剩余 4",self.text("#shotDetail"))
        p.click("#adoptChange")
        self.assertIn("取消后续指令",self.text("#filmNote"))
        p.click('[data-target-slot="5"]')
        p.click("#tryTarget")
        self.assertEqual(self.export_replay()["orders"],[])


    def test_single_action_custom_fight_has_no_redirect_and_preserves_literal_names(self):
        p = self.p
        p.click("#btnArchive")
        with p.expect_download() as exported:
            p.click("#exportSetup")
        config = json.loads(exported.value.path().read_text())
        config["name"] = "<b>末班船</b>"
        config["seed"] = 0
        config["units"] = [
            dict(config["units"][0], name="<em>船长</em>", icon="⚓", dex=99, skill=99,
                 weapon={"name":"<b>信号枪</b>", "damage":"50", "attacks":"1"}),
            dict(config["units"][3], name="码头的客人", maxHp=1)
        ]
        p.set_input_files("#importSetup", {
            "name":"two.json", "mimeType":"application/json",
            "buffer":json.dumps(config).encode(),
        })
        p.click("#btnFinish")
        p.set_viewport_size({"width":320,"height":640})
        p.click("#btnReview")
        self.assertEqual(p.get_attribute("#filmStep", "max"), "1")
        self.assertTrue(p.is_disabled("#filmPrev"))
        self.assertTrue(p.is_disabled("#filmNext"))
        self.assertFalse(p.is_visible("#tryTarget"))
        self.assertIn("没有可改选", self.text("#targetTitle"))
        self.assertIn(config["name"], self.text("#filmTitle"))
        self.assertIn("<em>船长</em>", self.text("#shotDetail"))
        self.assertEqual(p.locator("#shotDetail em, #shotDetail b, #filmTitle b").count(), 0)
        self.assertTrue(p.locator("#recordDialog").evaluate("d=>d.scrollWidth<=d.clientWidth+1"))
        p.click("#filmStart")
        self.assertIn("红方获胜", self.text("#victoryText"))
        self.assertFalse(p.is_visible("#reviewBar"))

    def test_recent_limit_does_not_evict_favorites_and_playback_cannot_edit_them(self):
        p = self.p
        p.fill("#seed","0")
        p.click("#btnFinish")
        p.click("#btnReview")
        p.click("#filmStar")
        favorite = self.export_replay()
        p.keyboard.press("Escape")
        for seed in range(1,13):
            p.fill("#seed",str(seed))
            p.click("#btnFinish")
        p.click("#btnHistory")
        self.assertEqual(p.locator("#recentList [data-film]").count(), 12)
        self.assertIn("种子 12", self.text('#recentList [data-film="0"]'))
        self.assertIn("种子 1", self.text('#recentList [data-film="11"]'))
        self.assertIn("种子 0", self.text("#savedFilms"))
        p.click("#savedFilms [data-film]")
        p.click("#filmStart")
        p.click("#btnReset")
        p.click("#btnClearArena")
        p.click("#btnClearArena")
        self.assertEqual(p.locator(".unit-card").count(), 0)
        p.click("#btnHistory")
        p.click("#savedFilms [data-film]")
        self.assertEqual(self.export_replay(), favorite)

    def test_expanded_presets_scenarios_options_and_quick_tools(self):
        p = self.p
        for key, red, blue in [
            ("innsmouth_raid", 3, 4),
            ("heavy_firepower", 3, 3),
            ("chicago_1920s", 3, 4),
            ("flamer_purge", 3, 3),
            ("sky_horrors", 3, 3),
            ("bullet_hell", 2, 6),
        ]:
            p.select_option("#scenario", key)
            self.assertEqual(p.locator("#redCards .unit-card").count(), red)
            self.assertEqual(p.locator("#blueCards .unit-card").count(), blue)
            self.assertGreaterEqual(p.locator(".portrait-svg").count(), 1)
            p.click("#btnFinish")
            self.assertTrue(p.is_visible("#victoryBanner"))

        p.click("#btnAddRed")
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(), 158)
        p.click('[data-deploy-group="human"]')
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(), 79)
        p.click('[data-deploy-group="mythos"]')
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(), 79)
        p.locator("#deployOptions [data-preset]").last.click()
        p.keyboard.press("Escape")
        self.assertEqual(p.locator("#redCards .unit-card").count(), 3)

        self.assertEqual(p.locator("#redTactic option").count(), 7)
        p.select_option("#redTactic", "deadliest")

        p.select_option("#scenario", "duel")
        base_hp = p.locator("#redCards .unit-card .hp-text").first.inner_text()
        self.assertEqual(base_hp, "12 / 12")

        p.click("#btnOptions")
        p.click('[data-red-dice="1"]')
        p.check("#ruleDodge")
        p.check("#ruleWoundStun")
        p.check("#rulePulpHp")
        p.keyboard.press("Escape")
        self.assertTrue(p.is_visible("#optionsBadge"))
        self.assertEqual(self.text("#optionsBadge"), "4")
        self.assertEqual(p.locator("#redCards .unit-card .hp-text").first.inner_text(), "24 / 24")

        p.set_viewport_size({"width": 320, "height": 820})
        self.assertLessEqual(p.evaluate("document.documentElement.scrollWidth"), 320)
        p.set_viewport_size({"width": 1366, "height": 860})

        p.fill("#seed", "42")
        p.click("#btnFinish")
        self.assertTrue(p.is_visible("#victoryBanner"))
        self.assertIn("规则", self.text("#logBody"))
        p.click("#btnReview")
        replay = self.export_replay()
        self.assertEqual(replay["setup"]["rules"], {
            "redDice": 1, "blueDice": 0, "dodge": True, "majorWoundStun": True, "pulpHp": True
        })
        p.keyboard.press("Escape")

        p.click("#btnOptions")
        p.click("#btnResetRules")
        p.keyboard.press("Escape")
        self.assertFalse(p.is_visible("#optionsBadge"))
        self.assertEqual(p.locator("#redCards .unit-card .hp-text").first.inner_text(), "12 / 12")

        p.click("#btnOptions")
        p.click("#btnQuickBrawl3")
        self.assertEqual(p.locator("#redCards .unit-card").count(), 3)
        self.assertEqual(p.locator("#blueCards .unit-card").count(), 3)
        p.click("#btnOptions")
        p.click("#btnQuickBrawl5")
        self.assertEqual(p.locator("#redCards .unit-card").count(), 5)
        self.assertEqual(p.locator("#blueCards .unit-card").count(), 5)
        p.click("#btnOptions")
        p.click("#btnQuickMirror")
        red_names = p.locator("#redCards .card-name").all_text_contents()
        blue_names = p.locator("#blueCards .card-name").all_text_contents()
        self.assertEqual(red_names, blue_names)

        p.select_option("#scenario", "tank_vs_mythos")
        p.click("#btnOptions")
        p.click("#btnQuickSwap")
        self.assertEqual(p.locator("#redCards .unit-card").count(), 3)
        self.assertEqual(p.locator("#blueCards .unit-card").count(), 1)

        p.click("#btnFooterRandom")
        self.assertEqual(p.locator("#redCards .unit-card").count(), 3)
        self.assertEqual(p.locator("#blueCards .unit-card").count(), 3)
        p.click("#btnFooterMirror")
        self.assertEqual(
            p.locator("#redCards .card-name").all_text_contents(),
            p.locator("#blueCards .card-name").all_text_contents(),
        )


    def test_redirect_preview_displays_new_dodge_and_matches_battle_log(self):
        p = self.p
        p.click("#btnOptions")
        p.check("#ruleDodge")
        p.keyboard.press("Escape")
        p.fill("#seed","6")
        p.click("#btnFinish")
        p.click("#btnReview")
        p.click('[data-film-step="9"]')
        self.assertIn("闪避",self.text('[data-target-slot="0"]'))
        self.assertIn("19 → 6",self.text('[data-target-slot="2"]'))
        p.click('[data-target-slot="0"]')
        p.click("#tryTarget")
        self.assertIn("闪避",self.text("#shotDetail"))
        branch = self.export_replay()
        self.assertEqual(branch["orders"][0]["target"],0)
        p.click("#filmJump")
        self.assertIn("闪避",self.text("#logBody").splitlines()[-1])
        p.click("#btnFinish")
        self.assertTrue(p.is_visible("#victoryText"))

    def test_new_card_filter_excludes_the_previous_wave_and_can_search_attack_traits(self):
        p=self.p
        p.select_option("#scenario","custom")
        p.click("#btnAddRed")
        p.click('#deployFilter [data-deploy-group="new"]')
        self.assertEqual(p.locator("#deployOptions .deck-label").count(),36)
        self.assertEqual(set(p.locator("#deployOptions .deck-label").all_text_contents()),
            {"装甲纵队","火箭阵地","空港急援","深海封锁"})
        p.fill("#deploySearch","灯塔")
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(),0)
        p.fill("#deploySearch","现代 重火力")
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(),13)
        p.fill("#deploySearch","M７２")
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(),0)
        for query,name in [("Ｍｋ １９","榴弹机枪组"),("155mm","自行榴弹炮"),("武装直升机","机载火箭巢"),
                           ("Father Dagon","父神达贡"),("Star-Spawn","星之眷族"),("Hunting Horror","恐怖猎手")]:
            p.fill("#deploySearch",query)
            self.assertEqual(p.locator("#deployOptions [data-preset]").count(),1)
            self.assertIn(name,self.text("#deployOptions"))
        p.click('#deployFilter [data-deploy-group="all"]')
        p.fill("#deploySearch","M７２")
        self.assertIn("反坦克手",self.text("#deployOptions"))
        p.fill("#deploySearch","古老者")
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(),1)
        for query,name in [("Elder Thing","古老者"),("Yith","伊斯人"),("星之彩","星之彩"),("Nightgaunt","夜魇")]:
            p.fill("#deploySearch",query)
            self.assertEqual(p.locator("#deployOptions [data-preset]").count(),1)
            self.assertIn(name,self.text("#deployOptions"))
        p.click('#deployFilter [data-deploy-group="all"]')
        p.fill("#deploySearch","夜市 连击")
        # 飞镖客的手里剑标称每轮两发，但一次只带一枚。
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(),1)
        self.assertIn("墨尾妖狐",self.text("#deployOptions"))
        p.fill("#deploySearch","电塔 连击")
        self.assertIn("铜线蜂",self.text("#deployOptions"))
        p.locator("#deployOptions [data-preset]").filter(has_text="铜线蜂").click()
        p.click("#deployDialog .btn-go")
        self.assertEqual(self.text("#redCards .card-name"),"铜线蜂")

    def test_deploy_filter_keeps_the_original_card_identity_and_handles_empty_results(self):
        p = self.p
        p.select_option("#scenario", "custom")
        p.click("#btnAddBlue")
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(), 158)
        p.click('#deployFilter [data-deploy-group="new"]')
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(), 36)
        p.select_option("#deployPack", "shoal")
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(), 9)
        p.click('#deployFilter [data-deploy-group="mythos"]')
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(), 4)
        p.fill("#deploySearch", "  放电  眩晕 ")
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(), 1)
        p.locator("#deployOptions [data-preset]").click(click_count=2)
        p.fill("#deploySearch", "弓箭")
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(), 0)
        p.click("#deployOptions [data-reset-filter]")
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(), 158)
        p.fill("#deploySearch", "m１３４")
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(), 1)
        p.click("#deployDialog .btn-go")
        self.assertEqual(p.locator("#blueCards .card-name").all_text_contents(), ["灯脊鳗", "灯脊鳗 #2"])
        p.locator("#blueCards [data-edit]").first.click()
        self.assertEqual(p.input_value("#ufIcon"), "CARD:lantern_eel")
        self.assertEqual(p.get_attribute('#palette [aria-pressed=true]', "title"), "灯脊鳗")
        p.click("#ufSubmitBtn")
        p.click("#btnAddRed")
        self.assertEqual(p.input_value("#deploySearch"), "")
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(), 158)

    def test_small_screens_fit_long_weapon_names_and_keep_the_filter_near_the_cards(self):
        p=self.p
        p.set_viewport_size({"width":320,"height":568})
        p.click("#btnAddBlue")
        p.select_option("#deployPack", "masque")
        self.assertLessEqual(p.eval_on_selector("#deployOptions","el=>el.scrollWidth-el.clientWidth"),1)
        p.click("#deployDialog .btn-go")
        p.click("#btnSandbox")
        p.click("#sbViewText")
        for width in [320,390,600,768]:
            p.set_viewport_size({"width":width,"height":750})
            panel=p.locator("#sbPalette")
            self.assertGreater(panel.evaluate("el=>el.scrollHeight-el.clientHeight"),0)
            self.assertLessEqual(panel.evaluate("el=>el.scrollWidth-el.clientWidth"),1)
        p.click('[data-piece="conductor"]')
        self.assertIn("终幕诅咒", self.text("#sbRosterTip"))
        p.fill("#sbSearch","弩")
        self.assertTrue(p.locator('[data-piece="surveyor"]').is_visible())
        self.assertEqual(p.eval_on_selector("#sbPalette","el=>el.scrollTop"),0)
        self.assertTrue(p.locator('[data-tool="select"][aria-pressed="true"]').is_visible())

    def test_missing_extension_file_keeps_classic_presets_playable(self):
        p = self.p
        p.route("**/assets/cards.js*", lambda r: r.abort())
        p.reload()
        p.click("#btnAddRed")
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(),14)
        self.assertFalse(p.is_visible("#deployPack"))
        self.assertFalse(p.is_visible('#deployFilter [data-deploy-group="new"]'))
        p.click("#deployDialog .btn-go")
        p.click("#btnSandbox")
        p.wait_for_selector("#sbGraphic")
        self.assertEqual(p.locator("#sbPalette [data-piece]").count(),14)
        p.click("#sbFinish")
        self.assertTrue(self.text("#sbResult"))

    def test_themed_rosters_are_playable_from_the_scenario_menu(self):
        p = self.p
        for theme, red in [
            ("shoal",5), ("colliery",4), ("canopy",5), ("masque",4),
            ("floe",5), ("dunes",4), ("rail",4), ("market",4), ("tower",3), ("eclipse",6), ("barrage",4), ("rift",5),
            ("convoy",5), ("battery",4), ("airlift",5), ("blockade",4)
        ]:
            self.assertEqual(p.locator(f'#scenario [value="{theme}"]').count(),1)
            p.select_option("#scenario", theme)
            self.assertEqual(p.locator("#redCards .unit-card").count(),red)
            self.assertEqual(p.locator("#blueCards .unit-card").count(),9-red)
            self.assertEqual(p.locator(".unit-card .portrait-art").count(),9)
            p.click("#btnFinish")
            self.assertTrue(p.is_visible("#victoryBanner"))
            p.click("#btnReview")
            self.assertIn(theme+".webp", p.locator("#shotDetail .portrait-art").evaluate(
                "el=>getComputedStyle(el).backgroundImage"))
            p.keyboard.press("Escape")

    def test_all_presets_have_distinct_artwork_in_deployment_and_replay(self):
        p = self.p
        p.click("#btnAddRed")
        art = p.locator("#deployOptions [data-preset] .portrait-art")
        self.assertEqual(art.count(),158)
        for i in [0, 6, *range(14,158,9)]:
            art.nth(i).scroll_into_view_if_needed()
            p.wait_for_function("el=>getComputedStyle(el).backgroundImage!=='none'", arg=art.nth(i).element_handle())
        info = art.evaluate_all("""async nodes=>{
            const ids = new Map(), coords=[];
            for(const el of nodes) {
                const css=getComputedStyle(el), src=css.backgroundImage;
                if (!ids.has(src)) {
                    if(!src.startsWith('url("http://localhost/assets/')) throw Error('missing art');
                    const img=new Image();
                    img.src=src.slice(5,-2);
                    await img.decode();
                    ids.set(src,ids.size);
                }
                coords.push(ids.get(src)+' '+css.backgroundPosition);
            }
            return [ids.size,new Set(coords).size];
        }""")
        self.assertEqual(info,[18,158])
        p.keyboard.press("Escape")
        p.select_option("#scenario","heavy_firepower")
        self.assertEqual(p.locator(".unit-card .portrait-art").count(),6)
        p.fill("#seed","4")
        p.click("#btnFinish")
        p.click("#btnReview")
        self.assertEqual(p.locator("#shotDetail .portrait-art").count(),1)

class ExpeditionTests(BrowserCase):
    def setUp(self):
        super().setUp()
        self.p.set_default_timeout(4000)

    def embark(self, seed=1928, crew="watch"):
        p = self.p
        p.click("#btnExpedition")
        p.click(f'[data-crew="{crew}"]')
        p.fill("#expSeed", str(seed))
        p.click("#expStart")
        p.wait_for_selector("#expCamp")

    def archive(self):
        with self.p.expect_download() as file:
            self.p.click("#expSave")
        return json.loads(file.value.path().read_text())

    def upload(self, data):
        self.p.set_input_files("#expFile", {
            "name": "voyage.json", "mimeType": "application/json",
            "buffer": json.dumps(data).encode()
        })

    def battle(self, road=0):
        self.p.click(f'[data-road="{road}"]')
        self.p.click("#expFight")
        self.p.wait_for_selector("#expLive")
        self.p.click("#expFinish")
        self.p.wait_for_selector("#expResult")

    def test_start_validation_and_camp_purchases_survive_reloading_without_arena_changes(self):
        p = self.p
        p.select_option("#scenario", "sky_horrors")
        p.click("#btnOptions")
        p.check("#rulePulpHp")
        p.keyboard.press("Escape")
        p.fill("#seed", "318")
        p.click("#btnFinish")
        log = self.text("#logBody")
        p.click("#btnExpedition")
        self.assertEqual(p.locator("[data-crew]").count(),3)
        p.fill("#expSeed", "4294967296")
        p.click("#expStart")
        self.assertIn("种子", self.text("#expNotice"))
        p.fill("#expSeed", "0")
        p.click("#expStart")
        self.assertEqual(p.locator("#expTeam [data-member]").count(),3)
        self.assertEqual(p.locator("[data-road]").count(),2)
        self.assertEqual(self.text("#expSupply"),"3")
        self.assertTrue(p.is_disabled('[data-buy="medic"]'))
        self.assertTrue(p.is_disabled("#expUndo"))
        p.click('[data-member="flame"]')
        p.click('[data-buy="armor"]')
        self.assertEqual(self.text("#expSupply"),"1")
        self.assertTrue(p.is_disabled('[data-buy="train"]'))
        p.click("#expUndo")
        self.assertEqual(self.text("#expSupply"),"3")
        p.click('[data-member="scout"]')
        p.click('[data-buy="train"]')
        saved = self.archive()
        self.assertEqual(saved["seed"],0)
        self.assertEqual(saved["actions"],[{"type":"train","id":"scout"}])
        p.keyboard.press("Escape")
        self.assertEqual(p.input_value("#scenario"),"sky_horrors")
        self.assertEqual(self.text("#logBody"),log)
        self.assertEqual(p.input_value("#seed"),"318")
        self.assertEqual(self.text("#optionsBadge"),"1")
        p.reload()
        p.click("#btnExpedition")
        self.assertEqual(self.text("#expSupply"),"1")
        self.assertEqual(self.archive(),saved)
        p.click("#expNew")
        p.click("#expCancelNew")
        self.assertEqual(self.archive(),saved)

    def test_fight_playback_step_skip_diary_and_load_record_in_arena(self):
        p = self.p
        self.embark(seed=6)
        p.click('[data-road="1"]')
        p.select_option("#expTactic","weakest")
        p.click("#expFight")
        p.click("#expPause")
        before = self.text("#expCounter")
        p.wait_for_timeout(850)
        self.assertEqual(self.text("#expCounter"),before)
        p.click("#expStep")
        self.assertNotEqual(self.text("#expCounter"),before)
        p.click("#expSpeed")
        self.assertIn("2",self.text("#expSpeed"))
        p.click("#expSpeed")
        self.assertIn("4",self.text("#expSpeed"))
        p.click("#expSpeed")
        self.assertIn("8",self.text("#expSpeed"))
        p.click("#expSpeed")
        self.assertIn("1",self.text("#expSpeed"))
        p.locator("#expTitle").focus()
        p.keyboard.press("Space")
        self.assertIn("暂停",self.text("#expPause"))
        p.keyboard.press("Space")
        self.assertIn("继续",self.text("#expPause"))
        p.click("#expPause")
        p.click("#expFinish")
        self.assertTrue(p.is_visible("#expResult"))
        saved = self.archive()
        self.assertEqual(saved["actions"][-1],{"type":"fight","road":1,"tactic":"weakest"})
        p.click('[data-diary="0"]')
        self.assertIn("缉私仓库",self.text("#filmTitle"))
        p.keyboard.press("Escape")
        self.assertTrue(p.is_visible("#expResult"))
        p.click('[data-diary="0"]')
        p.click("#filmStart")
        self.assertFalse(p.is_visible("#expeditionDialog"))
        self.assertFalse(p.is_visible("#recordDialog"))
        self.assertTrue(p.is_disabled("#btnExpedition"))
        p.click("#btnFinish")
        self.assertIn("缉私仓库",self.text("#logBody"))
        p.click("#btnExpedition")
        self.assertEqual(self.archive(),saved)

    def test_full_mobile_voyage_recruitment_and_victory(self):
        p = self.p
        p.set_viewport_size({"width":375,"height":812})
        self.embark(1928)
        p.click('[data-buy="armor"]')
        for level in range(4):
            if level == 1:
                count = p.locator("[data-member]").count()
                p.locator("[data-recruit]").first.click()
                self.assertEqual(p.locator("[data-member]").count(),count+1)
            self.battle()
            self.assertEqual(p.locator("[data-diary]").count(), level+1)
            self.assertFalse(p.is_visible("#expRally"))
            if level != 3:
                p.click("#expContinue")
        self.assertIn("灯塔重燃",self.text("#expResult"))
        self.assertFalse(p.is_visible("#expContinue"))
        self.assertIn("一鼓作气",self.text("#expHonors"))
        self.assertIn("261",self.text("#expHonors"))
        self.assertIn("爆破手",self.text("#expHonors"))
        self.assertEqual(p.locator("#expHonors .exp-survivor").count(),4)
        self.assertEqual(p.locator("#expHonors .gone").count(),2)
        with p.expect_download() as file:
            p.click("#expReport")
        report = file.value.path().read_text(encoding="utf-8-sig")
        for label in ["灯塔重燃","1928","特警","爆破手","调查员","一鼓作气","261","倾斜栈桥","废弃钟楼","黑礁船坞","螺旋塔梯"]:
            self.assertIn(label,report)
        p.click("#expLast summary")
        self.assertIn("本战生还",self.text("#expLast"))
        saved = self.archive()
        self.assertEqual(len([a for a in saved["actions"] if a["type"]=="fight"]),4)
        p.reload()
        p.click("#btnExpedition")
        self.assertIn("灯塔重燃",self.text("#expResult"))
        p.click('[data-diary="3"]')
        self.assertIn("螺旋塔梯",self.text("#filmTitle"))
        p.keyboard.press("Escape")
        p.keyboard.press("Escape")
        self.assertEqual(self.text("#hudRound"),"00")
        self.assertEqual(p.input_value("#scenario"),"harbor")

    def test_rally_once_file_import_cancel_and_no_storage(self):
        p = self.p
        p.add_init_script("Object.defineProperty(window,'localStorage',{get(){throw new Error('denied')}})")
        p.reload()
        self.embark(3,"raven")
        self.assertIn("存储",self.text("#expStorage"))
        self.battle(1)
        self.assertTrue(p.is_visible("#expRally"))
        saved = self.archive()
        p.click("#expRally")
        self.assertEqual(p.locator("#expTeam [data-member]").count(),3)
        self.assertEqual(self.text("#expSupply"),"3")
        self.battle(1)
        self.assertFalse(p.is_visible("#expRally"))
        self.assertFalse(p.is_visible("#expContinue"))
        self.assertIn("已重整",self.text('[data-diary="0"]'))
        self.assertEqual(p.locator("#expHonors .exp-survivor").count(),3)
        with p.expect_download() as file:
            p.click("#expReport")
        report = file.value.path().read_text(encoding="utf-8-sig")
        self.assertIn("长夜未尽", report)
        self.assertIn("已重整", report)
        self.assertNotIn("灯塔重燃", report)
        final = self.archive()
        self.upload(dict(saved,actions=[{"type":"rally"}]))
        p.wait_for_selector("#expNotice.hint-err")
        self.assertEqual(self.archive(),final)
        self.upload(saved)
        p.click("#expCancelImport")
        self.assertEqual(self.archive(),final)
        self.upload(saved)
        p.click("#expAccept")
        self.assertTrue(p.is_visible("#expRally"))
        self.assertEqual(self.archive(),saved)

    def test_close_during_playback_records_one_battle_and_stops_timers(self):
        p = self.p
        self.embark(seed=1927)
        p.click("#expFight")
        p.wait_for_selector("#expLive")
        p.keyboard.press("Escape")
        p.click("#btnExpedition")
        self.assertTrue(p.is_visible("#expResult"))
        saved = self.archive()
        self.assertEqual(len(saved["actions"]),1)
        p.click("#expContinue")
        p.wait_for_timeout(900)
        self.assertTrue(p.is_visible("#expCamp"))
        self.assertFalse(p.is_visible("#expLive"))
        self.assertEqual(p.locator("[data-diary]").count(),1)

    def test_expedition_geometry_across_widths(self):
        p = self.p
        for width in [320,360,390,540,768,912,1120,1440]:
            with self.subTest(width=width):
                p.set_viewport_size({"width":width,"height":790})
                def fits():
                    self.assertTrue(p.locator("#expeditionDialog").evaluate("d=>d.scrollWidth<=d.clientWidth+1"))
                    self.assertLessEqual(p.evaluate("document.documentElement.scrollWidth"),width)
                p.click("#btnExpedition")
                if p.is_visible("#expNew"):
                    p.click("#expNew")
                fits()
                p.fill("#expSeed", "1927")
                p.click("#expStart")
                fits()
                p.click('[data-road="1"]')
                p.click("#expFight")
                p.click("#expPause")
                fits()
                p.click("#expFinish")
                fits()
                p.keyboard.press("Escape")

    def test_command_bar_fits_phone_widths_with_all_rule_indicators(self):
        p = self.p
        p.click("#btnOptions")
        p.click('[data-red-dice="1"]')
        p.click('[data-blue-dice="-1"]')
        p.check("#ruleDodge")
        p.check("#ruleWoundStun")
        p.check("#rulePulpHp")
        p.keyboard.press("Escape")
        self.assertEqual(self.text("#optionsBadge"),"5")
        for width in [320,330,352,376,379,380,390,405,430,440,460,510,640,641,768,981,1024,1171,1380]:
            with self.subTest(width=width):
                p.set_viewport_size({"width":width,"height":815})
                self.assertTrue(p.locator(".command").evaluate(
                    "e=>[e,e.querySelector('.tools')].every(s=>s.scrollWidth<=s.clientWidth+1)"))
                self.assertLessEqual(p.evaluate("document.documentElement.scrollWidth"),width)
                self.assertGreaterEqual(p.locator("#seed").bounding_box()["width"],78)

    def test_plan_survives_reopen_reload_import_and_shared_sound_button(self):
        p = self.p
        self.embark(6)
        p.click('[data-road="1"]')
        p.select_option("#expTactic", "fastest")
        draft = self.archive()
        self.assertEqual(draft["actions"], [])
        p.keyboard.press("Escape")
        p.click("#btnExpedition")
        self.assertEqual(p.input_value("#expTactic"), "fastest")
        p.reload()
        p.click("#btnExpedition")
        self.assertIn("缉私仓库", self.text("#expFight"))
        self.assertEqual(p.input_value("#expTactic"), "fastest")
        p.click('[data-road="0"]')
        p.select_option("#expTactic", "random")
        self.upload(draft)
        p.click("#expAccept")
        p.click("#expFight")
        p.click("#expPause")
        p.click("#expSound")
        self.assertEqual(p.get_attribute("#expSound", "aria-pressed"), "false")
        self.assertEqual(p.get_attribute("#btnSound", "aria-pressed"), "false")
        p.click("#expFinish")
        self.assertEqual(self.archive()["actions"], [{"type":"fight","road":1,"tactic":"fastest"}])
        p.click("#expRewatch")
        self.assertEqual(p.get_attribute("#expSound", "aria-pressed"), "false")
        p.click("#expSound")
        self.assertEqual(p.get_attribute("#btnSound", "aria-pressed"), "true")

    def test_wounded_custom_unit_preserves_entry_hp_after_edits_and_reset(self):
        p = self.p
        p.set_viewport_size({"width":360,"height":780})
        p.locator("#redCards [data-edit]").first.click()
        p.fill("#ufStartHp", "13")
        p.click("#ufSubmitBtn")
        self.assertTrue(p.is_visible("#unitDialog"))
        self.assertIn("入场生命",self.text("#unitError"))
        p.fill("#ufStartHp", "5")
        p.click("#ufSubmitBtn")
        hp = p.locator("#redCards .unit-card .hp-text").first
        self.assertEqual(hp.inner_text(),"5 / 12")
        p.click("#btnFinish")
        p.click("#btnReset")
        self.assertEqual(hp.inner_text(),"5 / 12")
        self.assertNotIn("满值",self.text("#logBody"))
        p.locator("#redCards [data-edit]").first.click()
        self.assertEqual(p.input_value("#ufStartHp"),"5")
        p.fill("#ufName","负伤的调查员")
        p.click("#ufSubmitBtn")
        p.click("#btnOptions")
        p.check("#rulePulpHp")
        p.keyboard.press("Escape")
        self.assertEqual(hp.inner_text(),"10 / 24")
        p.locator("#redCards [data-edit]").first.click()
        p.fill("#ufStartHp", "")
        p.click("#ufSubmitBtn")
        self.assertEqual(hp.inner_text(),"24 / 24")

    def test_camp_shows_tied_opening_targets_and_expandable_intel_on_phone(self):
        p = self.p
        p.set_viewport_size({"width":320,"height":720})
        self.embark(1928)
        p.select_option("#expTactic","fastest")
        self.assertIn("食尸鬼 #2",self.text("#expFocus"))
        self.assertIn("随机",self.text("#expFocus"))
        p.click('[data-road="1"]')
        p.select_option("#expTactic","weakest")
        self.assertIn("咒术师",self.text("#expFocus"))
        self.assertIn("调查员",self.text("#expFocus"))
        p.locator(".intel-row").first.click()
        self.assertIn("深潜者利爪与鱼叉",self.text(".exp-intel"))
        self.assertIn("敏捷 55",self.text(".exp-intel"))
        self.assertIn("+1D4",self.text(".exp-intel"))
        self.assertTrue(p.locator("#expeditionDialog").evaluate("d=>d.scrollWidth<=d.clientWidth+1"))
        self.assertEqual(self.archive()["actions"], [])

    def test_other_tabs_refresh_progress_and_cancel_stale_pending_imports(self):
        self.embark(1928)
        p = self.p
        old = self.archive()
        other = self.context.new_page()
        other.goto("http://localhost/")
        other.click("#btnExpedition")
        p.click('[data-buy="armor"]')
        other.wait_for_function("document.querySelector('#expSupply')?.textContent==='1'")
        self.upload(old)
        p.wait_for_selector("#expImport")
        other.click("#expFight")
        p.wait_for_selector("#expResult")
        self.assertTrue(p.is_hidden("#expImport"))
        self.assertIn("标签页",self.text("#expNotice"))
        self.assertFalse(p.locator("#expScene").evaluate("n=>n.inert"))
        p.click("#expContinue")
        other.wait_for_selector("#expCamp")
        self.assertIn("穿城",other.inner_text("#expCamp"))
        other.click('[data-road="1"]')
        p.wait_for_function("document.querySelector('#expFight')?.innerText.includes('地窖暗道')")
        p.reload()
        p.click("#btnExpedition")
        self.assertEqual(p.locator("[data-diary]").count(),1)
        self.assertIn("地窖暗道",self.text("#expFight"))
        self.assertEqual(self.text("#expSupply"),"4")
        self.assertEqual([a["type"] for a in self.archive()["actions"]],["armor","fight","next"])

    def test_corrupted_local_save_can_be_replaced_without_changing_the_arena(self):
        p = self.p
        p.evaluate("localStorage.setItem('coc7e-arena.expedition.v1','broken JSON')")
        p.reload()
        p.click("#btnExpedition")
        self.assertIn("存档损坏",self.text("#expStorage"))
        p.fill("#expSeed","4294967295")
        p.click("#expStart")
        self.assertTrue(p.is_hidden("#expStorage"))
        data = self.archive()
        self.assertEqual(data["seed"],4294967295)
        self.upload(dict(data,plan={"road":1,"tactic":"constructor"}))
        p.wait_for_selector("#expNotice.hint-err")
        self.assertTrue(p.is_hidden("#expImport"))
        self.assertEqual(self.archive(),data)
        p.keyboard.press("Escape")
        self.assertEqual(p.input_value("#scenario"),"harbor")
        p.reload()
        p.click("#btnExpedition")
        self.assertEqual(self.archive(),data)

class EndlessTests(BrowserCase):
    def setUp(self):
        super().setUp()
        self.context.set_default_timeout(6000)

    def enter(self):
        self.p.goto("http://localhost/#endless")
        self.p.wait_for_selector("#expEndless[aria-pressed=true]")
        self.p.wait_for_selector("#expScene > section")

    def launch(self, seed=0, crew="north"):
        self.enter()
        p=self.p
        p.fill("#expSeed",str(seed))
        p.click(f'[data-crew="{crew}"]')
        p.click("#expStart")
        p.wait_for_selector("#expCamp")

    def archive(self):
        with self.p.expect_download() as dl:
            self.p.click("#expSave")
        return json.loads(dl.value.path().read_text())

    def upload(self, data):
        self.p.set_input_files("#expFile", {"name":"voyage.json","mimeType":"application/json",
            "buffer":json.dumps(data).encode()})

    def finish(self):
        p=self.p
        p.click("#expFight")
        p.click("#expFinish")
        p.wait_for_selector("#expResult")

    def test_field_replay_exports_a_branchable_free_board_without_awarding_another_win(self):
        p=self.p
        self.enter()
        self.upload(json.loads((ROOT/"docs/endless-field.json").read_text()))
        p.click("#expAccept")
        p.click("#expResumeField")
        p.click("#sbSuggest")
        p.click("#sbIssue")
        p.click("#sbFinish")
        self.assertIn("红方获胜",self.text("#sbResult"))
        self.assertTrue(p.is_visible("#sbExport"))
        self.assertIn("存为沙盒",self.text("#sbExport"))
        p.click("#sbBack")
        with p.expect_download() as item:
            p.click("#sbExport")
        file=json.loads(item.value.path().read_text(encoding="utf-8-sig"))
        self.assertEqual(file["format"],"coc7e-arena-sandbox")
        self.assertEqual(file["progress"]["step"],6)
        self.assertEqual(file["progress"]["limit"],7)
        self.assertEqual(file["progress"]["orders"][0]["target"],3)
        p.click("#sbClose")
        p.wait_for_selector("#expResult")
        end=self.archive()
        p.click('#expeditionDialog [data-close-dialog]')
        p.click("#btnSandbox")
        p.set_input_files("#sbFile",{"name":"field.json","mimeType":"application/json",
            "buffer":json.dumps(file).encode()})
        p.click("#sbAcceptImport")
        self.assertTrue(p.is_visible("#sbIssue"))
        p.select_option("#sbOrder","focus")
        p.select_option("#sbTarget","4")
        p.click("#sbIssue")
        p.click("#sbFinish")
        self.assertIn("蓝方获胜",self.text("#sbResult"))
        p.click("#sbClose")
        p.click("#btnExpedition")
        p.wait_for_selector("#expContinue")
        self.assertEqual(self.archive(),end)

    def test_field_highlight_opens_the_peak_hit_from_a_saved_result(self):
        p=self.p
        p.click("#btnExpedition")
        example=json.loads((ROOT/"docs/endless-field.json").read_text())
        self.upload(example)
        p.click("#expAccept")
        p.click("#expResumeField")
        self.assertEqual(self.text("#sbStepCount"),"6")
        p.click('#sbGrid [data-cell="J5"]')
        self.assertIn("友军 1",self.text("#sbAim"))
        p.click("#sbSuggest")
        self.assertIn("K5",self.text("#sbAim"))
        p.click("#sbIssue")
        p.click("#sbStep")
        self.assertIn("红方获胜",self.text("#sbResult"))
        p.click("#sbReturn")
        p.wait_for_selector("#expResult")
        self.assertIn("爆炸 1 次",self.text("#expSalvo"))
        saved=self.archive()
        p.reload()
        p.click("#expHighlight")
        self.assertEqual(self.text("#sbStepCount"),"7")
        self.assertIn("波及 1 人",self.text("#sbNow"))
        self.assertFalse(p.is_visible("#sbCommand"))
        p.click("#sbReturn")
        p.wait_for_selector("#expResult")
        self.assertEqual(self.archive(),saved)
        with p.expect_download() as item:
            p.click("#expReport")
        self.assertIn("爆炸 1 次",item.value.path().read_text(encoding="utf-8-sig"))

    def test_field_roundtrip_replay_and_actual_rewards(self):
        p=self.p
        self.launch(72,"west")
        def modules():
            return p.evaluate("""performance.getEntriesByType('resource').map(e=>new URL(e.name).pathname)
                .filter(x=>x.startsWith('/assets/sandbox.')).sort()""")
        self.assertEqual(modules(),[])
        camp=self.archive()
        self.assertTrue(p.is_visible("#expCommand"))
        p.click("#expCommand")
        p.wait_for_selector("#sbDuty")
        self.assertEqual(modules(),["/assets/sandbox.css","/assets/sandbox.js"])
        self.assertIn("风暴堤岸",self.text("#sbDuty"))
        self.assertEqual(p.locator("#sbActor option").count(),3)
        self.assertIn("坦克",self.text("#sbActor"))
        self.assertTrue(p.is_visible("#sbAim"))
        for element in ["#sbImport","#sbReset","#sbExport","#sbDeploy"]:
            self.assertFalse(p.is_visible(element))
        self.assertTrue(p.is_disabled("#sbSeek"))
        self.assertTrue(p.is_disabled("#sbBack"))
        p.click("#sbReturn")
        p.wait_for_selector("#expCamp")
        self.assertEqual(self.archive(),camp)
        p.click("#expCommand")
        p.click("#sbViewText")
        self.assertEqual(p.url,"http://localhost/#endless")
        p.click("#sbIssue")
        p.click("#sbStep")
        self.assertEqual(self.text("#sbStepCount"),"1")
        self.assertTrue(p.locator("#sbLog [data-seek]").first.is_disabled())
        before=self.text("#sbNow")
        p.keyboard.press("Escape")
        p.wait_for_selector("#expField")
        self.assertFalse(p.is_visible("#expFight"))
        playing=self.archive()
        self.assertEqual(playing["version"],2)
        self.assertEqual(playing["field"],{"step":1,"orders":[{"step":0,"type":"focus","slot":0,"target":3}]})
        p.reload()
        p.wait_for_selector("#expField")
        self.assertEqual(self.archive(),playing)
        p.click("#expResumeField")
        self.assertEqual(self.text("#sbNow"),before)
        p.click("#sbFinish")
        self.assertIn("红方获胜",self.text("#sbResult"))
        self.assertIn("已结算",self.text("#sbDuty"))
        self.assertEqual(self.text("#sbStepCount"),"4")
        p.click("#sbBack")
        self.assertFalse(p.is_visible("#sbIssue"))
        p.click("#sbReturn")
        p.wait_for_selector("#expResult")
        self.assertTrue(p.is_visible("#expContinue"))
        end=self.archive()
        self.assertNotIn("field",end)
        self.assertEqual(end["actions"][-1]["type"],"sortie")
        self.assertEqual(end["actions"][-1]["orders"],playing["field"]["orders"])
        p.click("#expRewatch")
        self.assertEqual(self.text("#sbStepCount"),"0")
        self.assertFalse(p.is_visible("#sbCommand"))
        p.click("#sbStep")
        self.assertEqual(self.text("#sbNow"),before)
        p.click("#sbFinish")
        p.click("#sbClose")
        self.assertEqual(self.archive(),end)
        p.click("#expContinue")
        p.wait_for_selector("#expCamp")
        next_wave=self.archive()
        p.click('[data-diary="0"]')
        p.click("#sbFinish")
        self.assertIn("红方获胜",self.text("#sbResult"))
        p.click("#sbReturn")
        self.assertEqual(self.archive(),next_wave)
        self.finish()
        p.reload()
        p.wait_for_selector("#expResult")
        self.assertEqual([a["type"] for a in self.archive()["actions"]],["sortie","next","fight"])

    def test_field_preserves_the_independent_sandbox_and_leaves_only_red_in_command(self):
        p=self.p
        p.click("#btnSandbox")
        p.select_option("#sbScene","salvo")
        p.click("#sbPrepare")
        p.click("#sbSuggest")
        p.click("#sbIssue")
        p.click("#sbStep")
        shot=self.text("#sbNow")
        p.click("#sbViewText")
        p.click("#sbClose")
        p.click("#btnExpedition")
        p.click("#expEndless")
        p.fill("#expSeed","0")
        p.click("#expStart")
        p.click("#expCommand")
        p.click('#sbGrid [data-cell="I4"]')
        self.assertEqual(p.input_value("#sbOrder"),"focus")
        self.assertEqual(p.input_value("#sbTarget"),"4")
        self.assertEqual(p.input_value("#sbActor"),"0")
        p.click("#sbIssue")
        p.click("#sbReturn")
        self.assertEqual(self.archive()["field"]["orders"][0]["target"],4)
        p.click('#expeditionDialog [data-close-dialog]')
        p.click("#btnSandbox")
        self.assertTrue(p.is_visible("#sbRows"))
        self.assertTrue(p.is_visible("#sbImport"))
        self.assertEqual(self.text("#sbNow"),shot)
        p.click("#sbReset")
        self.assertEqual(p.input_value("#sbScene"),"salvo")
        p.click("#sbUndo")
        self.assertEqual(p.input_value("#sbScene"),"quay")

    def test_field_retry_load_import_and_rally_from_failure(self):
        p=self.p
        self.launch(4750,"east")
        camp=self.archive()
        p.route("**/assets/sandbox.js*",lambda r:r.abort(),times=1)
        p.click("#expCommand")
        p.wait_for_selector("#expNotice.hint-err")
        self.assertEqual(self.archive(),camp)
        p.click("#expCommand")
        p.select_option("#sbOrder","focus")
        p.click("#sbIssue")
        p.click("#sbReturn")
        pending=self.archive()
        self.upload({**pending,"field":{"step":0,"orders":[{"step":0,"slot":3,"type":"stop"}]}})
        p.wait_for_selector("#expNotice.hint-err")
        self.assertEqual(self.archive(),pending)
        p.route("**/assets/sandbox.css*",lambda r:r.abort(),times=1)
        p.reload()
        p.wait_for_selector("#expNotice.hint-err")
        self.assertTrue(p.is_visible("#expStory[aria-pressed=true]"))
        self.assertEqual(p.evaluate("JSON.parse(localStorage.getItem('coc7e-arena.endless.v1'))"),pending)
        p.click("#expEndless")
        p.click("#expResumeField")
        p.click("#sbFinish")
        self.assertIn("蓝方获胜",self.text("#sbResult"))
        p.click("#sbReturn")
        p.click("#expRally")
        self.assertTrue(p.is_visible("#expCommand"))
        self.assertEqual(self.archive()["actions"][-1]["type"],"rally")
        self.upload(pending)
        p.click("#expAccept")
        self.assertTrue(p.is_visible("#expResumeField"))
        self.assertEqual(self.archive(),pending)

    def test_field_and_pause_fit_mobile_and_do_not_download_portrait_sheets(self):
        p=self.p
        self.launch(72,"west")
        def fits(selector):
            for width in (320,360,390,540,650,768,831,960,1280):
                p.set_viewport_size({"width":width,"height":760})
                self.assertTrue(p.locator(selector).evaluate("e=>e.scrollWidth<=e.clientWidth+1"),(width,selector))
        fits("#expeditionDialog")
        prior=p.evaluate("performance.getEntriesByType('resource').length")
        p.click("#expCommand")
        fits("#sandboxDialog")
        fits("#sbTimeline")
        fits("#sbPanel")
        self.assertTrue(p.is_visible("#sbGrid .squad-art"))
        self.assertEqual(p.evaluate("""n=>performance.getEntriesByType('resource').slice(n)
            .filter(r=>r.name.includes('.webp')).map(r=>new URL(r.name).pathname)""",prior),["/assets/board.webp"])
        p.click("#sbStep")
        p.click("#sbReturn")
        p.wait_for_selector("#expField")
        fits("#expeditionDialog")

    def test_field_restores_commanded_unit_and_focus_and_other_tabs_stop_old_actions(self):
        p=self.p
        self.launch(72,"west")
        other=self.context.new_page()
        other.goto("http://localhost/#endless")
        other.wait_for_selector("#expCamp")
        p.click("#expCommand")
        p.select_option("#sbActor","1")
        p.select_option("#sbOrder","focus")
        p.select_option("#sbTarget","4")
        p.click("#sbIssue")
        other.wait_for_selector("#expField")
        other.click("#expResumeField")
        self.assertEqual(other.input_value("#sbActor"),"1")
        self.assertEqual(other.input_value("#sbTarget"),"4")
        self.assertIn("K4",other.inner_text("#sbAim"))
        other.click("#sbStep")
        p.wait_for_selector("#sandboxDialog",state="hidden")
        p.wait_for_selector("#expField")
        self.assertEqual(self.archive()["field"]["step"],1)
        other.click("#sbFinish")
        p.wait_for_selector("#expResult")
        self.assertTrue(p.is_visible("#expContinue"))
        self.assertEqual(len(self.archive()["actions"]),1)
        other.close()

    def test_field_remains_playable_without_storage_and_routes_return_to_the_free_board(self):
        p=self.p
        p.add_init_script("""Object.defineProperty(window,'localStorage',{get(){throw new Error('blocked')}})""")
        p.reload()
        self.launch(0,"north")
        p.click("#expCommand")
        p.click("#sbStep")
        self.assertIn("仅本页",self.text("#sbDuty"))
        p.evaluate("location.hash='sandbox-text'")
        p.wait_for_selector("#sbMapbar")
        self.assertTrue(p.is_visible("#sbText"))
        self.assertTrue(p.is_visible("#sbImport"))
        p.click("#sbClose")
        p.wait_for_selector("#btnExpedition")
        p.click("#btnExpedition")
        p.wait_for_selector("#expField")
        self.assertEqual(self.archive()["field"]["step"],1)
        p.click("#expResumeField")
        self.assertEqual(self.text("#sbStepCount"),"1")
        p.click("#sbFinish")
        p.click("#sbReturn")
        p.wait_for_selector("#expResult")
        self.assertEqual(len(self.archive()["actions"]),1)

    def test_both_saves_are_independent_and_the_new_view_loads_only_when_requested(self):
        p=self.p
        p.click("#btnExpedition")
        self.assertTrue(p.is_visible("#expEndless"))
        p.fill("#expSeed","1928")
        p.click("#expStart")
        p.click('[data-buy="armor"]')
        story=self.archive()
        def resources():
            return sorted(p.evaluate("""() => performance.getEntriesByType('resource')
                .map(e=>new URL(e.name).pathname.split('/').pop()).filter(f=>f.startsWith('endless.'))"""))
        self.assertEqual(resources(),[])
        p.click("#expEndless")
        p.wait_for_selector("#expArmored")
        p.fill("#expSeed","72")
        self.assertIn("坦克",self.text('[data-crew="west"]'))
        p.click("#expArmored")
        self.assertIn("坦克",self.text('[data-crew][aria-pressed=true]'))
        selected=p.locator('[data-crew][aria-pressed=true]').get_attribute("data-crew")
        p.click("#expStart")
        self.assertIn("坦克",self.text("#expTeam"))
        p.wait_for_load_state("networkidle")
        self.assertEqual(resources(),["endless.css","endless.js","endless.webp"])
        endless=self.archive()
        self.assertEqual(endless["crew"],selected)
        self.assertEqual(endless["format"],"coc7e-arena-endless")
        self.assertEqual(p.url,"http://localhost/#endless")
        p.reload()
        p.wait_for_selector("#expCamp")
        self.assertEqual(self.archive(),endless)
        p.click("#expStory")
        self.assertEqual(self.archive(),story)
        self.upload(endless)
        p.wait_for_selector("#expImport")
        self.assertIn("无尽",self.text("#expImportInfo"))
        p.click("#expCancelImport")
        self.assertEqual(self.archive(),story)
        self.upload(endless)
        p.click("#expAccept")
        self.assertEqual(self.archive(),endless)
        self.upload({**endless,"actions":[{"type":"recruit","id":"cultist"}]})
        p.wait_for_selector("#expNotice.hint-err")
        self.assertEqual(self.archive(),endless)
        p.click("#expStory")
        self.assertEqual(self.archive(),story)
        p.keyboard.press("Escape")
        self.assertEqual(p.url,"http://localhost/")

    def test_refresh_swap_and_cancel_on_a_full_team_and_keyboard_signup(self):
        p=self.p
        self.launch(72,"west")
        self.assertIn("坦克",self.text("#expTeam"))
        old=p.locator("[data-recruit]").all_text_contents()
        p.click("#expRefresh")
        self.assertNotEqual(p.locator("[data-recruit]").all_text_contents(),old)
        self.assertEqual(self.text("#expSupply"),"5")
        p.click("#expUndo")
        self.assertEqual(p.locator("[data-recruit]").all_text_contents(),old)
        p.locator("[data-recruit]").first.press("Enter")
        self.assertEqual(p.locator("[data-member]").count(),4)
        self.finish()
        p.click("#expContinue")
        self.assertEqual(p.locator("[data-member]").count(),4)
        p.click('[data-member="mortar"]')
        before=self.archive()
        p.locator("[data-recruit]").first.click()
        p.click("#expKeep")
        self.assertEqual(self.archive(),before)
        p.locator("[data-recruit]").first.click()
        p.click("#expReplace")
        self.assertEqual(p.locator('[data-member="mortar"]').count(),0)
        self.assertEqual(p.locator("[data-member]").count(),4)
        p.click("#expUndo")
        self.assertEqual(self.archive(),before)
        self.assertEqual(p.locator('[data-member="mortar"]').count(),1)

    def test_six_waves_on_a_phone_with_tank_boss_rewards_replay_and_high_score(self):
        p=self.p
        p.set_viewport_size({"width":360,"height":780})
        self.launch()
        def fits():
            self.assertTrue(p.locator("#expeditionDialog").evaluate("d=>d.scrollWidth<=d.clientWidth+1"))
        for wave in range(1,7):
            fits()
            self.assertIn(f"第 {wave} 波",self.text("#expCamp"))
            if wave==3:
                self.assertTrue(p.is_visible('[data-recruit="tank_120mm"]'))
            if p.locator("[data-member]").count()<4:
                p.locator("[data-recruit]").first.click()
            if wave>=3:
                self.assertIn("坦克",self.text("#expTeam"))
            if wave==5:
                self.assertIn("首领",self.text(".exp-intel"))
                p.locator(".intel-row").first.click()
                self.assertIn("夏塔克鸟", self.text(".exp-intel"))
                self.assertIn("梦寻秘境卡达斯", self.text(".exp-intel"))
            p.click("#expFight")
            p.click("#expPause")
            fits()
            if wave==3:
                self.assertIn("坦克",self.text("#expBattle"))
                p.click("#expStep")
                p.reload()
                p.wait_for_selector("#expResult")
            else:
                p.click("#expFinish")
            fits()
            self.assertEqual(p.locator("[data-reward]").count(),3)
            self.assertEqual(p.locator("[data-diary]").count(),wave)
            if wave==5:
                p.locator("[data-diary]").last.click()
                self.assertIn("第 5 波",self.text("#filmTitle"))
                p.keyboard.press("Escape")
            p.locator("[data-reward]").first.click()
            p.click("#expContinue")
        self.assertIn("第 7 波",self.text("#expCamp"))
        self.assertIn("6 波",self.text("#expBest"))
        p.click("#expNew")
        p.click("#expStart")
        self.assertIn("6 波",self.text("#expBest"))
        p.click("#expStory")
        self.assertTrue(p.is_visible("#expDeparture"))

    def test_final_defeat_and_rally_produce_an_endless_report(self):
        p=self.p
        self.launch(34)
        p.select_option("#expTactic","fastest")
        p.click('[data-road="1"]')
        self.finish()
        p.click("#expRally")
        self.assertIn("已重整",self.text(".exp-diary"))
        self.finish()
        self.assertFalse(p.is_visible("#expRally"))
        self.assertTrue(p.is_visible("#expAgain"))
        with p.expect_download() as dl:
            p.click("#expReport")
        report=dl.value.path().read_text()
        self.assertIn("无尽守港",report)
        self.assertIn("已重整",report)
        self.assertNotIn("/4 站",report)
        p.click("#expAgain")
        p.click("#expCancelNew")
        self.assertTrue(p.is_visible("#expResult"))

    def test_battle_rows_track_the_replay_without_rebuilding_all_portraits(self):
        p=self.p
        self.enter()
        self.upload(json.loads((ROOT/"docs/endless-0.json").read_text()))
        p.click("#expAccept")
        p.click('[data-recruit="tank_120mm"]')
        p.click("#expFight")
        p.click("#expPause")
        frames=p.evaluate("""() => {
            const rows=[...document.querySelectorAll('.exp-combatant')];
            const portraits=rows.map(row=>row.querySelector('.portrait'));
            const snapshots=[];
            for(let i=0;i<19;i++){
                document.getElementById('expStep').click();
                const same=portraits.every((el,j)=>el.isConnected && rows[j].contains(el));
                const live=[...document.querySelectorAll('.exp-combatant')];
                const health=live.map(el=>el.querySelector('small').innerText);
                const dead=live.filter(el=>el.classList.contains('gone')).length;
                const acting=live.filter(el=>el.classList.contains('acting')).length;
                const messages=document.querySelectorAll('#expPlays > div').length;
                snapshots.push({same,health,dead,acting,messages});
            }
            return snapshots;
        }""")
        self.assertTrue(all(t["same"] and t["acting"]==1 for t in frames))
        self.assertTrue(all(t["messages"]==min(i+1,3) for i,t in enumerate(frames)))
        for t in frames:
            self.assertEqual(t["health"].count("阵亡"),t["dead"])
        self.assertEqual(frames[-1]["health"],["HP 12 / 20","HP 71 / 80","阵亡","阵亡","阵亡"])
        p.click("#expStep")
        self.assertIn("守住第 3 波",self.text("#expResult"))


    def test_mixed_drafts_and_the_bestiary_share_one_compact_portrait_sheet(self):
        p=self.p
        self.enter()
        for i in range(16):
            p.fill("#expSeed",str(i))
        p.click("#expGuide")
        p.click("#expCreatures summary")
        self.assertEqual(p.locator("#expCreatures dt").count(),9)
        self.assertIn("古老者",self.text("#expCreatures"))
        self.assertIn("星之彩",self.text("#expCreatures"))
        self.assertIn("Colour Out of Space",self.text("#expCreatures"))
        self.assertIn("原创",self.text("#expCreatures"))
        p.click("#expGuide")
        p.fill("#expSeed","72")
        p.click('[data-crew="west"]')
        p.click("#expStart")
        p.click("#expRefresh")
        p.wait_for_load_state("networkidle")
        files=p.evaluate("""() => performance.getEntriesByType('resource')
            .map(e=>new URL(e.name).pathname.split('/').pop()).filter(s=>s.endsWith('.webp'))""")
        self.assertIn("squads.webp",files)
        self.assertFalse(set(files)-{"squads.webp","scenes.webp","coast.webp","people.webp","harbor.webp","endless.webp"})
        self.assertTrue(p.locator("#expTeam .portrait-art.squad-art").first.evaluate(
            "e => getComputedStyle(e).backgroundImage.includes('squads.webp')"))

    def test_damage_matches_the_roll_and_mobile_route_shortcut_reaches_enemy_intel(self):
        p=self.p
        p.set_viewport_size({"width":320,"height":684})
        self.enter()
        p.fill("#expSeed","4294967296")
        self.assertTrue(p.is_disabled("#expStart"))
        self.assertIn("4294967295",self.text("#expSeedError"))
        p.fill("#expSeed","10")
        self.assertIn("12D10",self.text('[data-crew="north"]'))
        p.fill("#expSeed","72")
        self.assertIn("15D10",self.text('[data-crew="west"]'))
        p.click('[data-crew="west"]')
        p.click("#expStart")
        p.click('[data-member="tank_120mm"]')
        self.assertIn("15D10",self.text(".exp-treatment"))
        p.click("#expLoadout summary")
        self.assertIn("10D10/2码",self.text("#expLoadout"))
        self.assertIn("1 发",self.text("#expLoadout"))
        p.click("#expIntelJump")
        self.assertTrue(p.locator(".exp-intel").evaluate("e=>e.getBoundingClientRect().y<innerHeight-60"))
        self.assertEqual(p.url,"http://localhost/#endless")
        p.click('[data-road="1"]')
        p.click("#expFight")
        p.click("#expPause")
        self.assertLess(p.locator("#expPlays > div").first.bounding_box()["height"],50)
        p.click("#expFinish")
        p.locator("[data-reward]").last.click()
        name=p.locator("[data-reward]").last.get_attribute("data-reward")
        p.click("#expRewatch")
        p.click("#expFinish")
        self.assertEqual(p.locator('[data-reward][aria-pressed=true]').get_attribute("data-reward"),name)
        p.click("#expContinue")
        self.assertEqual(self.archive()["actions"][-1],{"type":"next","reward":name})

    def test_loading_the_other_mode_preserves_memory_when_storage_is_blocked(self):
        p=self.p
        p.add_init_script("""Object.defineProperty(window,'localStorage',{get(){throw new Error('blocked')}})""")
        p.reload()
        p.click("#btnExpedition")
        p.fill("#expSeed","1928")
        p.click("#expStart")
        p.click('[data-buy="armor"]')
        story=self.archive()
        p.click("#expEndless")
        p.wait_for_selector("#expArmored")
        p.click("#expStart")
        p.click("#expRefresh")
        self.assertIn("本页",self.text("#expStorage"))
        endless=self.archive()
        self.upload(story)
        p.click("#expCancelImport")
        self.assertEqual(self.archive(),endless)
        p.click("#expStory")
        self.assertEqual(self.archive(),story)
        p.click("#expEndless")
        self.assertEqual(self.archive(),endless)
        self.upload(story)
        p.click("#expAccept")
        self.assertEqual(self.archive(),story)
        self.assertFalse(p.is_visible("#expRefresh"))
        p.click("#expEndless")
        self.assertEqual(self.archive(),endless)
        p.goto("http://localhost/#sandbox-text")
        p.wait_for_selector("#sandboxDialog[open]")
        self.assertFalse(p.is_visible("#expeditionDialog"))
        p.goto("http://localhost/#endless")
        p.wait_for_selector("#expeditionDialog[open]")
        self.assertFalse(p.is_visible("#sandboxDialog"))
        self.assertEqual(self.archive(),endless)

    def test_alternating_tabs_sync_the_inactive_slot_and_cancel_stale_previews(self):
        p=self.p
        self.launch(72,"west")
        first=self.archive()
        other=self.context.new_page()
        other.goto("http://localhost/#endless")
        other.wait_for_selector("#expRefresh")
        other.click("#expRefresh")
        p.wait_for_selector("#expUndo:enabled")
        second=self.archive()
        self.assertNotEqual(first,second)
        self.upload(first)
        p.wait_for_selector("#expImport")
        other.click("#expUndo")
        p.wait_for_selector("#expImport",state="hidden")
        self.assertEqual(self.archive(),first)
        p.click("#expStory")
        other.click('[data-buy="armor"]')
        p.click("#expEndless")
        self.assertEqual(self.archive()["actions"],[{"type":"armor","id":"mortar"}])
        other.close()

    def test_route_payout_preview_never_exceeds_the_remaining_storage(self):
        p=self.p
        self.enter()
        self.upload(json.loads((ROOT/"docs/endless-0.json").read_text()))
        p.click("#expAccept")
        for wave in range(3,14):
            if p.locator("[data-member]").count()<4:
                p.locator("[data-recruit]").first.click()
            if wave==13:
                self.assertEqual(self.text("#expSupply"),"29")
                self.assertEqual([t.strip() for t in p.locator(".road-title b").all_inner_texts()],["+1","+1"])
            self.finish()
            p.click("#expContinue")
        self.assertEqual(self.text("#expSupply"),"30")
        self.assertEqual([t.strip() for t in p.locator(".road-title b").all_inner_texts()],["已满","已满"])
        p.click('[data-buy="armor"]')
        self.assertEqual([t.strip() for t in p.locator(".road-title b").all_inner_texts()],["+2","+2"])
        p.click("#expUndo")
        self.assertIn("已满",self.text('[data-road="1"]'))


    def test_saved_boss_and_late_game_fit_all_layouts_and_preserve_rolls(self):
        p=self.p
        self.enter()
        sample=json.loads((ROOT/"docs/endless-0.json").read_text())
        self.upload(sample)
        p.click("#expAccept")
        self.assertEqual(self.archive(),sample)
        for wave in range(3,12):
            if p.locator("[data-member]").count()<4:
                p.locator("[data-recruit]").first.click()
            self.finish()
            p.click("#expContinue")
        self.assertEqual(p.locator("[data-diary]").count(),6)
        archive=self.archive()
        self.assertEqual(archive["checkpoint"]["chapter"],5)
        p.reload()
        p.wait_for_selector("#expCamp")
        self.assertEqual(self.archive(),archive)
        p.click('[data-road="1"]')
        self.assertEqual(p.locator(".intel-row").count(),6)
        def fits():
            for width in (320,360,390,540,650,660,768,831,960,1280):
                with self.subTest(width=width):
                    p.set_viewport_size({"width":width,"height":765})
                    self.assertTrue(p.locator("#expeditionDialog").evaluate("d=>d.scrollWidth<=d.clientWidth+1"))
                    self.assertLessEqual(p.evaluate("document.documentElement.scrollWidth"),width)
        fits()
        p.click("#expFight")
        p.click("#expPause")
        fits()
        p.click("#expFinish")
        fits()
        p.click("#expNew")
        p.fill("#expSeed","72")
        fits()

    def test_missing_card_library_cannot_reroll_or_replace_an_existing_save(self):
        p=self.p
        save=json.loads((ROOT/"docs/endless-0.json").read_text())
        p.evaluate("f=>localStorage.setItem('coc7e-arena.endless.v1',JSON.stringify(f))",save)
        p.route("**/assets/cards.js*",lambda r:r.abort(),times=1)
        p.goto("http://localhost/?offline=1#endless")
        p.wait_for_selector("#expNotice.hint-err")
        self.assertIn("卡包",self.text("#expNotice"))
        self.assertTrue(p.is_visible("#expStory[aria-pressed=true]"))
        self.assertFalse(p.is_visible("#expArmored"))
        self.assertEqual(p.evaluate("JSON.parse(localStorage.getItem('coc7e-arena.endless.v1'))"),save)
        p.reload()
        p.wait_for_selector('#expCamp [data-recruit="tank_120mm"]')
        self.assertEqual(self.archive(),save)


    def test_mode_loading_failure_can_retry_and_closing_cancels_a_late_switch(self):
        p=self.p
        p.route("**/assets/endless.js*",lambda r:r.abort(),times=1)
        p.click("#btnExpedition")
        p.click("#expEndless")
        p.wait_for_selector("#expNotice.hint-err")
        self.assertTrue(p.is_visible("#expStart"))
        p.click("#expEndless")
        p.wait_for_selector("#expArmored")
        p.keyboard.press("Escape")
        p.wait_for_selector("#expeditionDialog",state="hidden")
        self.assertEqual(p.url,"http://localhost/")
        p.reload()
        pending=[]
        p.route("**/assets/endless.js*",lambda r:pending.append(r),times=1)
        p.click("#btnExpedition")
        with p.expect_request("**/assets/endless.js*"):
            p.click("#expEndless")
        p.keyboard.press("Escape")
        p.wait_for_selector("#expeditionDialog",state="hidden")
        pending[0].fulfill(path=INDEX.parent/"assets/endless.js",content_type="text/javascript")
        p.wait_for_load_state("networkidle")
        self.assertFalse(p.is_visible("#expeditionDialog"))
        self.assertEqual(p.url,"http://localhost/")


class FrontTests(BrowserCase):
    def setUp(self):
        super().setUp()
        self.context.set_default_timeout(6000)

    def enter(self):
        self.p.goto("http://localhost/#frontline")
        self.p.wait_for_selector("#expFrontline[aria-pressed=true]")
        self.p.wait_for_selector("#expScene > section")

    def start(self,seed=3):
        self.enter()
        self.p.fill("#expSeed",str(seed))
        self.p.click('[data-crew="north"]')
        self.p.click("#expStart")
        self.p.wait_for_selector("#expSupport")

    def saved(self,slot="frontline"):
        return self.p.evaluate("slot=>JSON.parse(localStorage.getItem('coc7e-arena.'+slot+'.v1'))",slot)

    def boss(self):
        p=self.p
        p.click("#btnExpedition")
        p.set_input_files("#expFile",ROOT/"docs/frontline-13.json")
        p.wait_for_selector("#expImport")
        self.assertIn("联合防线",self.text("#expImportInfo"))
        p.click("#expAccept")
        p.wait_for_selector("#expThreat")

    def test_home_portals_keep_modes_readable_on_laptop_and_fit_on_phone(self):
        p=self.p
        for width in (320,360,555,831,1024,1201,1280,1366,1440,1600):
            with self.subTest(width=width):
                p.set_viewport_size({"width":width,"height":860})
                self.assertTrue(p.locator(".game-portals button").evaluate_all(
                    "els=>els.length===3 && els.every(el=>el.clientWidth && el.scrollWidth<=el.clientWidth+1)"))
                if width >= 1201:
                    self.assertIn("炮火封锁",self.text("#btnSandbox"))
                    self.assertIn("图形 / 纯文字",self.text("#btnSandbox"))
                    self.assertIn("首领战",self.text("#btnFrontline"))
                    self.assertTrue(p.locator(".sb-tagline,.front-tagline,#expTagline").evaluate_all(
                        "els=>els.every(el=>el.clientWidth && el.scrollHeight<=el.clientHeight+1)"))

    def test_home_and_tab_enter_the_same_independent_mode_and_can_pick_any_fighter(self):
        p=self.p
        self.assertTrue(p.is_visible("#btnFrontline"))
        p.click("#btnFrontline")
        p.wait_for_selector("#expFleet")
        self.assertIn("#frontline",p.url)
        self.assertIn("79 张人类卡",self.text("#expDeparture"))
        self.assertEqual(p.locator("#expCall optgroup option").count(),79)
        p.select_option("#expCall","gunship")
        self.assertIn("武装直升机",self.text("[data-crew][aria-pressed=true]"))
        p.select_option("#expCall","tank_120mm")
        self.assertIn("坦克",self.text("[data-crew][aria-pressed=true]"))
        p.click("#expFleet")
        self.assertEqual(p.input_value("#expSeed"),"115")
        self.assertIn("导弹快艇",self.text('[data-crew="east"][aria-pressed=true]'))
        p.click("#expStart")
        p.click('[data-recruit="gunship"]')
        self.assertEqual(p.locator("[data-member]").count(),4)
        self.assertIn("武装直升机",self.text("#expTeam"))
        self.assertEqual(self.saved()["format"],"coc7e-arena-frontline")
        self.assertNotIn("sandbox.js",p.evaluate("performance.getEntriesByType('resource').map(r=>r.name).join()"))
        p.click("#expGuide")
        p.click("#expCreatures summary")
        self.assertEqual(p.locator("#expCreatures dt").count(),27)
        self.assertEqual(p.locator("#expCreatures .front-art").count(),18)
        p.click("#expEndless")
        p.wait_for_selector("#expArmored")
        p.click("#expGuide")
        self.assertEqual(p.locator("#expCreatures dt").count(),9)
        self.assertNotIn("vanguard.webp",p.locator("#expDraft").inner_html())
        p.click("#expGuide")
        p.fill("#expSeed","72")
        p.click("#expStart")
        p.click("#expStory")
        p.fill("#expSeed","1928")
        p.click("#expStart")
        p.click("#expFrontline")
        p.wait_for_selector("#expSupport")
        self.assertEqual(self.saved("expedition")["seed"],1928)
        self.assertEqual(self.saved("endless")["seed"],72)
        self.assertEqual(self.saved()["seed"],115)
        self.assertEqual(p.locator("[data-member]").count(),4)
        p.reload()
        p.wait_for_selector("#expThreat")
        with p.expect_download() as dl:
            p.click("#expSave")
        self.assertEqual(json.loads(dl.value.path().read_text()),self.saved())

    def test_support_preview_route_choice_undo_and_quick_report(self):
        p=self.p
        self.start()
        self.assertEqual(p.locator(".front-mission").count(),2)
        self.assertNotEqual(*p.locator(".front-mission").all_text_contents())
        p.click('[data-road="1"]')
        old=p.locator(".intel-row").all_text_contents()
        p.click('[data-support="salvo"]')
        changed=p.locator(".intel-row").all_text_contents()
        self.assertNotEqual(old,changed)
        self.assertIn("舰炮齐射",self.text("#expSupport"))
        p.click('[data-support="shield"]')
        self.assertEqual(old,p.locator(".intel-row").all_text_contents())
        p.click('[data-support="salvo"]')
        p.select_option("#expTactic","weakest")
        p.click("#expRefresh")
        p.click("#expUndo")
        p.reload()
        p.wait_for_selector('[data-support="salvo"][aria-pressed=true]')
        self.assertEqual(self.saved()["plan"],dict(road=1,tactic="weakest",support="salvo",rescue=False))
        self.assertEqual(changed,p.locator(".intel-row").all_text_contents())
        p.click("#expFight")
        self.assertIn("闪电战",self.text("#expObjective"))
        p.click("#expFinish")
        self.assertIn("舰炮齐射",self.text("#expTask"))
        self.assertIn("支援",self.text("#expTask"))
        with p.expect_download() as dl:
            p.click("#expReport")
        report=dl.value.path().read_text(encoding="utf-8-sig")
        for word in ["联合防线","任务","舰炮齐射","闪电战"]:
            self.assertIn(word,report)
        p.click("#expEndless")
        p.wait_for_selector("#expArmored")
        self.assertIn("最佳 0 波",self.text("#expBest"))
        p.click("#expFrontline")
        p.wait_for_selector("#expTask")
        self.assertIn("最佳 1 波",self.text("#expBest"))
        p.click("#expContinue")
        self.assertTrue(p.is_visible('[data-support="none"][aria-pressed=true]'))
        self.assertEqual(self.saved()["plan"]["support"],"none")

    def test_boss_drill_replays_a_real_frontline_save_and_never_overwrites_progress_or_records(self):
        p=self.p
        self.start()
        p.click('[data-support="shield"]')
        saved=self.saved()
        p.click("#expGuide")
        p.click("#expTryBoss")
        p.wait_for_selector("#expDrill")
        self.assertIn("#dagon",p.url)
        self.assertIn("父神达贡",self.text("#expThreat"))
        with p.expect_download() as dl:
            p.click("#expSave")
        sample=json.loads((ROOT/"docs/frontline-13.json").read_text())
        self.assertEqual(json.loads(dl.value.path().read_text()),sample)
        p.click('[data-rescue="true"]')
        p.click("#expFight")
        p.click("#expFinish")
        self.assertIn("救回 1 人",self.text("#expTask"))
        self.assertEqual(self.saved(),saved)
        self.assertIsNone(p.evaluate("localStorage.getItem('coc7e-arena.frontline.best.v1')"))
        p.click("#expRestartDrill")
        p.wait_for_selector('[data-rescue="false"][aria-pressed=true]')
        p.click("#expEndDrill")
        p.wait_for_selector('[data-support="shield"][aria-pressed=true]')
        self.assertEqual(self.saved(),saved)
        self.assertEqual(p.url,"http://localhost/#frontline")
        self.assertIn("最佳 0 波",self.text("#expBest"))
        p.goto("http://localhost/#dagon")
        p.wait_for_selector("#expDrill")
        p.reload()
        p.wait_for_selector("#expThreat")
        p.click("#expCommand")
        p.click("#sbStep")
        self.assertIn("仅本页保留",self.text("#sbDuty"))
        p.click("#sbReturn")
        p.click("#expEndDrill")
        p.wait_for_selector('[data-support="shield"][aria-pressed=true]')
        self.assertEqual(self.saved(),saved)

    def test_drill_from_draft_needs_no_existing_save(self):
        p=self.p
        self.enter()
        p.click("#expDemo")
        p.wait_for_selector("#expDrill")
        self.assertIsNone(self.saved())
        self.assertIn("情报 3 / 3",self.text("#expThreat"))
        p.click("#expEndDrill")
        p.wait_for_selector("#expDeparture")
        self.assertIsNone(self.saved())
        self.assertFalse(p.is_visible("#expDrill"))

    def test_tactical_orders_survive_reload_and_both_views(self):
        p=self.p
        self.start()
        p.click('[data-support="lift"]')
        p.click("#expCommand")
        self.assertIn("先锋出击",self.text("#sbObjective"))
        p.click("#sbViewText")
        p.click("#sbIssue")
        p.click("#sbStep")
        before=self.text("#sbNow")
        p.click("#sbReturn")
        self.assertIn("空降突袭",self.text("#expField"))
        self.assertEqual(self.saved()["field"]["step"],1)
        self.assertEqual(self.saved()["plan"]["support"],"lift")
        self.assertIn("#frontline",p.url)
        p.reload()
        p.click("#expResumeField")
        self.assertEqual(self.text("#sbNow"),before)
        p.click("#sbViewText")
        p.click("#sbViewGraph")
        p.click("#sbFinish")
        outcome=self.text("#sbObjective")
        self.assertIn("先锋出击",outcome)
        self.assertIn("达成",outcome)
        p.click("#sbReturn")
        self.assertIn("空降突袭",self.text("#expTask"))
        result=self.saved()
        self.assertEqual(result["actions"][-1]["type"],"sortie")
        p.click("#expRewatch")
        p.click("#sbFinish")
        self.assertEqual(self.text("#sbObjective"),outcome)
        p.click("#sbReturn")
        self.assertEqual(self.saved(),result)

    def test_boss_choice_changes_threat_and_recovers_real_casualties(self):
        p=self.p
        self.boss()
        self.assertIn("父神达贡",self.text("#expThreat"))
        self.assertIn("已压制",self.text("#expThreat"))
        self.assertIn("支援已满",self.text("#expSupport"))
        self.assertIn("支援已满",self.text('[data-road="1"]'))
        p.click('[data-support="shield"]')
        self.assertNotIn("支援已满",self.text("#expSupport"))
        self.assertIn("支援 +1",self.text('[data-road="1"]'))
        p.click('[data-support="none"]')
        old=p.locator(".intel-row").all_text_contents()
        p.click('[data-rescue="true"]')
        self.assertNotEqual(p.locator(".intel-row").all_text_contents(),old)
        self.assertIn("搜救",self.text("#expThreat"))
        p.click('[data-rescue="false"]')
        self.assertEqual(p.locator(".intel-row").all_text_contents(),old)
        p.click('[data-rescue="true"]')
        p.reload()
        p.wait_for_selector('[data-rescue="true"][aria-pressed=true]')
        p.click("#expCommand")
        p.click("#sbFinish")
        p.click("#sbReturn")
        self.assertIn("救回 3 人",self.text("#expTask"))
        self.assertNotIn("−0",self.text("#expTask"))
        self.assertEqual(p.locator(".exp-end-crew .exp-survivor").filter(has_text="已救回").count(),3)
        self.assertEqual(p.locator(".exp-end-crew .gone").count(),0)
        p.click("#expContinue")
        self.assertEqual(p.locator("[data-member]").count(),4)
        self.assertIn("情报 0 / 3",self.text("#expThreat"))
        self.assertIn("母神海德拉",self.text("#expThreat"))
        self.assertFalse(p.is_visible('[data-rescue="true"]'))

    def test_invalid_import_and_other_tabs_cannot_cross_replace_voyages(self):
        p=self.p
        self.start()
        other=self.context.new_page()
        other.goto("http://localhost/#frontline")
        other.click('[data-support="shield"]')
        p.wait_for_selector('[data-support="shield"][aria-pressed=true]')
        saved=self.saved()
        bad={**saved,"plan":{**saved["plan"],"rescue":True}}
        p.set_input_files("#expFile",{"name":"bad.json","mimeType":"application/json",
            "buffer":json.dumps(bad).encode()})
        p.wait_for_selector("#expNotice.hint-err")
        self.assertEqual(self.saved(),saved)
        other.click("#expEndless")
        other.click("#expStart")
        self.assertEqual(self.saved(),saved)
        self.assertTrue(p.is_visible("#expThreat"))
        self.assertEqual(self.saved("endless")["format"],"coc7e-arena-endless")

    def test_new_mode_fits_phone_and_tablet_breakpoints(self):
        p=self.p
        def fits():
            for width in (320,360,390,470,600,664,768,830,960,1120,1280):
                with self.subTest(width=width):
                    p.set_viewport_size({"width":width,"height":740})
                    self.assertLessEqual(p.evaluate("document.documentElement.scrollWidth"),width)
                    self.assertTrue(p.locator("#expeditionDialog").evaluate("d=>d.scrollWidth<=d.clientWidth+1"))
                    self.assertTrue(p.locator(".game-portals button").evaluate_all(
                        "nodes=>nodes.every(d=>d.scrollWidth<=d.clientWidth+1)"))
        self.boss()
        fits()
        p.set_viewport_size({"width":360,"height":780})
        self.assertIn("先锋出击",self.text("#expRouteJump"))
        p.click("#expRouteJump")
        self.assertTrue(p.locator('[data-road="0"]').evaluate("e=>document.activeElement===e"))
        p.click('[data-rescue="true"]')
        p.click('[data-road="1"]')
        self.assertIn("钢铁防线",self.text("#expRouteJump"))
        p.click('[data-support="salvo"]')
        fits()
        p.click("#expFight")
        p.click("#expFinish")
        fits()
        p.click("#expNew")
        p.click("#expFleet")
        fits()
        p.click("#expGuide")
        p.click("#expCreatures summary")
        fits()

    def test_mission_footer_fits_on_mobile_in_both_views_and_after_settlement(self):
        p=self.p
        p.goto("http://localhost/#dagon")
        p.click('[data-rescue="true"]')
        p.click("#expCommand")
        p.wait_for_selector("#sbObjective")
        for action in ("#sbStep","#sbViewText","#sbFinish","#sbViewGraph"):
            p.click(action)
            self.assertIn("先锋出击",self.text("#sbObjective"))
            for width in (320,360,768,841,1024):
                with self.subTest(action=action,width=width):
                    p.set_viewport_size({"width":width,"height":740})
                    self.assertTrue(p.locator("#sandboxDialog").evaluate("d=>d.scrollWidth<=d.clientWidth+1"))
                    for selector in ("#sbReturn","#sbObjective","#sbRun"):
                        box=p.locator(selector).bounding_box()
                        self.assertGreaterEqual(box["x"],0)
                        self.assertLessEqual(box["x"]+box["width"],width+1)
                        self.assertLessEqual(box["y"]+box["height"],741)
        self.assertIn("任务未达成",self.text("#sbObjective"))
        p.click("#sbReturn")
        self.assertIn("救回 3 人",self.text("#expTask"))

    def test_optional_weapons_can_be_selected_independently_of_deployment(self):
        p=self.p
        p.click("#btnOpenData")
        self.assertIn("104",self.text("#dataDialogStatus"))
        p.click("#btnUseFront")
        p.wait_for_function("document.querySelector('#dataDialogStatus').textContent.includes('116')")
        p.fill("#dataTableSearch","联合防线")
        self.assertEqual(p.locator("#dataTableBody tr").count(),12)
        self.assertIn("155mm",self.text("#dataTableBody"))
        p.click("#dataDialog [data-close-dialog]")
        p.click("#btnNewUnit")
        p.select_option("#ufWeaponCat","联合防线")
        self.assertEqual(p.locator('#ufWeaponSelect option:not([value="__CUSTOM__"])').count(),12)
        self.assertIn("舰对舰导弹",self.text("#ufWeaponSelect"))
        p.keyboard.press("Escape")
        p.click("#btnOpenData")
        p.click("#btnUseDriveNative")
        self.assertIn("104",self.text("#dataDialogStatus"))



class FootprintTests(BrowserCase):
    def test_lighter_graphics_keep_the_board_and_dice_and_follow_system_motion(self):
        p=self.p
        p.emulate_media(reduced_motion="no-preference")
        p.fill("#seed","47")
        p.click("#btnRules")
        setting="#rulesDialog [data-lite]"
        p.check(setting)
        p.keyboard.press("Escape")
        p.click("#btnStep")
        roll=self.text("#diceReadout")
        self.assertNotEqual(roll,"--")
        self.assertEqual(p.evaluate("vfxCanvas.width*vfxCanvas.height"),0)
        self.assertEqual(p.locator(".float-text").count(),0)
        p.click("#btnReset")
        p.click("#btnExpedition")
        p.click("#expGuide")
        self.assertTrue(p.is_checked("#expHelp [data-lite]"))
        p.goto("http://localhost/?scene=salvo#sandbox")
        p.click("#sbHelp")
        self.assertTrue(p.is_checked("#sbManual [data-lite]"))
        p.click("#sbHelp")
        p.click("#sbPrepare")
        self.assertEqual(p.locator("#sbGrid .sb-risk").count(),1)
        p.click("#sbStep")
        now=self.text("#sbNow")
        self.assertIn("误伤",now)
        self.assertGreater(p.locator("#sbGrid .sb-token").count(),0)
        self.assertEqual(p.locator(".sb-fx *").count(),0)
        p.click("#sbBack")
        p.click("#sbHelp")
        p.uncheck("#sbManual [data-lite]")
        p.click("#sbHelp")
        self.assertTrue(p.evaluate("() => { sbStep.click(); return !!document.querySelector('.sb-fx *'); }"))
        self.assertEqual(self.text("#sbNow"),now)
        p.emulate_media(reduced_motion="reduce")
        p.wait_for_function("!document.querySelector('.sb-fx *')")
        p.click("#sbHelp")
        self.assertTrue(p.is_checked("#sbManual [data-lite]"))
        self.assertTrue(p.is_disabled("#sbManual [data-lite]"))
        p.emulate_media(reduced_motion="no-preference")
        p.wait_for_function("!document.querySelector('#sbManual [data-lite]').checked")
        p.goto("http://localhost/")
        p.fill("#seed","47")
        p.click("#btnStep")
        self.assertEqual(self.text("#diceReadout"),roll)
        p.wait_for_function("vfxCanvas.width>0")

    def test_lighter_graphics_sync_and_work_without_storage(self):
        p=self.p
        p.emulate_media(reduced_motion="no-preference")
        p.click("#btnRules")
        other=self.context.new_page()
        other.goto("http://localhost/#sandbox-text")
        other.click("#sbHelp")
        other.check("#sbManual [data-lite]")
        p.wait_for_function("document.querySelector('#rulesDialog [data-lite]').checked")
        p.uncheck("#rulesDialog [data-lite]")
        other.wait_for_function("!document.querySelector('#sbManual [data-lite]').checked")
        other.close()
        p.add_init_script("Object.defineProperty(window,'localStorage',{get(){throw new Error('blocked')}})")
        p.set_viewport_size({"width":320,"height":660})
        p.goto("http://localhost/?scene=salvo#sandbox")
        p.click("#sbHelp")
        p.check("#sbManual [data-lite]")
        self.assertIn("仅本页",self.text("#sbManual"))
        self.assertTrue(p.locator("#sbManual").evaluate("e=>e.scrollWidth<=e.clientWidth+1"))
        p.click("#sbHelp")
        p.click("#sbStep")
        self.assertIn("误伤",self.text("#sbNow"))
        self.assertEqual(p.locator(".sb-fx *").count(),0)

    def test_small_arena_visual_effects_coalesce_extra_refreshes(self):
        p = self.p
        p.emulate_media(reduced_motion="no-preference")
        p.fill("#seed","1928")
        # Drive both refreshes and timers on one clock. A skipped refresh must not need a
        # callback just to advance physics. Include refresh rates not divisible by 60.
        simulate = """([hz,precision]) => {
          const frames=new Map(), timers=new Map(), proto=CanvasRenderingContext2D.prototype;
          const clear=proto.clearRect, arc=proto.arc, random=Math.random;
          let residue=null;
          const {requestAnimationFrame, cancelAnimationFrame, setTimeout, clearTimeout}=window;
          let now=0, id=0, callbacks=0, peak=0, pixels=0, firstSpark=null, lastSpark=0, shells=0;
          const paints=[];
          try {
            Math.random=()=>.5;
            performance.now=()=>now;
            window.requestAnimationFrame=fn=>{frames.set(++id,fn); return id};
            window.cancelAnimationFrame=i=>frames.delete(i);
            window.setTimeout=(fn,ms)=>{timers.set(++id,{fn,at:now+Math.max(1,ms)}); return id};
            window.clearTimeout=i=>timers.delete(i);
            proto.clearRect=function(...args){
              if (this.canvas===vfxCanvas) pixels+=args[2]*args[3];
              return clear.apply(this,args);
            };
            proto.arc=function(...args){
              if (this.canvas===vfxCanvas) {
                // The sight, casings or sparks appear on every frame of this volley.
                // A frame can clear two regions or only erase the previous drawing.
                if (paints.at(-1)!==now) paints.push(now);
                peak=Math.max(peak,vfxCanvas.width*vfxCanvas.height);
                if (this.fillStyle==='#eab308') shells++;
                if (this.fillStyle==='#ff4d5e') {firstSpark??=now; lastSpark=now}
              }
              return arc.apply(this,args);
            };
            btnReset.click();
            btnStep.click();
            for (let i=0;i<=hz*2;i++) {
              const t=i*1000/hz;
              const next=precision ? Math.round(t/precision)*precision : t;
              for (;;) {
                const due=[...timers].filter(([,t])=>t.at<=next).sort((a,b)=>a[1].at-b[1].at)[0];
                if (!due) break;
                const [key,{fn,at}]=due;
                timers.delete(key);
                now=at;
                fn();
              }
              now=next;
              const pending=[...frames.values()];
              frames.clear();
              callbacks+=pending.length;
              pending.forEach(fn=>fn(now));
              if (i===hz && vfxCanvas.width && vfxCanvas.height) {
                const rgba=vfxCanvas.getContext('2d').getImageData(0,0,vfxCanvas.width,vfxCanvas.height);
                residue=rgba.data.some(value=>value!==0);
              }
            }
            return {callbacks,draws:paints.length,flight:paints.filter(t=>t<300).length,
                    peak,pixels,firstSpark,lastSpark,shells,residue,step:reviewIndex.textContent,
                    pending:frames.size+timers.size,final:vfxCanvas.width*vfxCanvas.height};
          } finally {
            delete performance.now;
            Math.random=random;
            proto.clearRect=clear;
            proto.arc=arc;
            Object.assign(window,{requestAnimationFrame,cancelAnimationFrame,setTimeout,clearTimeout});
          }
        }"""
        # Privacy settings can round refresh timestamps to whole multiples of 2 ms.
        for hz, precision in ((60,0), (60,2), (90,0), (120,0), (144,0), (240,0)):
            with self.subTest(hz=hz,precision=precision):
                result=p.evaluate(simulate,[hz,precision])
                draws=result["draws"]
                self.assertTrue(33 <= draws < 45, result)
                self.assertTrue(17 <= result["flight"] <= 19, result)
                # The old, coarse canvas allocated 1024 × 384 pixels for this shot.
                self.assertTrue(0 < result["peak"] < 1024*384, result)
                self.assertEqual(result["step"],"1 / 1")
                self.assertGreater(result["shells"],0)
                self.assertAlmostEqual(result["firstSpark"],210,delta=18)
                self.assertAlmostEqual(result["lastSpark"],792,delta=40)
                self.assertIs(result["residue"],False)
                self.assertEqual((result["pending"],result["final"]),(0,0))
                self.assertLessEqual(result["callbacks"],draws+5)
                # The old canvas erased 7.47 million pixels, including the gap between
                # spent shells on the left and the impact on the right after the last shot.
                self.assertLess(result["pixels"],7_000_000)

    def test_full_motion_follows_the_log_until_the_reader_scrolls_back(self):
        p=self.p
        p.set_viewport_size({"width":390,"height":740})
        p.emulate_media(reduced_motion="no-preference")
        p.fill("#seed","1928")
        first, held, last = p.evaluate("""() => {
          const snap=()=>[logBody.scrollTop,logBody.scrollHeight-logBody.clientHeight];
          for (let i=0;i<3;i++) btnStep.click();
          const first=snap();
          logBody.scrollTop=0;
          btnStep.click();
          const held=snap();
          logBody.scrollTop=logBody.scrollHeight;
          btnStep.click();
          return [first,held,snap()];
        }""")
        self.assertGreater(first[1],0)
        self.assertAlmostEqual(*first,delta=1)
        self.assertGreater(held[1],first[1])
        self.assertEqual(held[0],0)
        self.assertGreater(last[1],held[1])
        self.assertAlmostEqual(*last,delta=1)

    def test_small_match_does_not_mount_unused_dialogs(self):
        p = self.p
        def mounted():
            return sorted(p.locator("dialog").evaluate_all("nodes=>nodes.map(el=>el.id)"))
        initial = ["expeditionDialog", "sandboxDialog"]
        self.assertEqual(mounted(), initial)
        p.fill("#seed","1928")
        p.click("#btnStep")
        p.click("#btnFinish")
        self.assertEqual(mounted(), initial)
        for button, dialog in [("btnSummary","summaryDialog"), ("btnReview","recordDialog"),
                               ("btnNewUnit","unitDialog"), ("btnOpenData","dataDialog")]:
            initial.append(dialog)
            for _ in range(2):
                p.click("#"+button)
                p.wait_for_selector("#"+dialog+"[open]")
                self.assertEqual(mounted(), sorted(initial))
                p.keyboard.press("Escape")
                p.wait_for_selector("#"+dialog, state="hidden")
        self.assertIn("104", p.text_content("#dataDialogStatus"))

    def test_sandbox_limits_portrait_nodes_and_clears_picker_on_progress_import(self):
        p = self.p
        p.goto("http://localhost/#sandbox")
        p.wait_for_selector("#sbPalette .portrait-art")
        cards = p.locator("#sbPalette [data-piece]")
        self.assertEqual(cards.count(), 158)
        self.assertLess(p.locator("#sbPalette .portrait").count(), 40)
        height = p.eval_on_selector("#sbPalette","el=>el.scrollHeight")
        last = cards.last
        last.focus()
        last.scroll_into_view_if_needed()
        last.locator(".portrait-art").wait_for()
        self.assertEqual(p.eval_on_selector("#sbPalette","el=>el.scrollHeight"),height)
        self.assertLess(p.locator("#sbPalette .portrait").count(),40)
        p.keyboard.press("Enter")
        self.assertEqual(last.get_attribute("aria-pressed"),"true")
        p.click("#sbViewText")
        self.assertEqual(cards.count(),158)
        self.assertEqual(p.locator("#sbPalette .portrait").count(),0)
        p.set_input_files("#sbFile", ROOT/"docs/sandbox-1928.json")
        p.click("#sbAcceptImport")
        p.wait_for_selector("#sbReset")
        self.assertEqual(cards.count(),0)
        p.click("#sbReset")
        self.assertEqual(cards.count(),158)

    def test_themed_board_loads_classic_art_only_on_demand(self):
        p = self.p
        p.set_viewport_size({"width":390, "height":740})
        pictures = set()
        p.on("request", lambda r: pictures.add(r.url.split("/")[-1]) if r.resource_type=="image" else None)
        p.goto("http://localhost/?pack=market#sandbox")
        p.wait_for_load_state("networkidle")
        self.assertEqual(pictures, {"board.webp", "market.webp"})
        self.assertEqual(p.locator("#sbPalette [data-piece]").count(),158)
        # Scroll the filtered result into view, without exposing other rows first.
        p.eval_on_selector("#sbSearch", "n=>{n.value='狙击手'; n.dispatchEvent(new Event('input'))}")
        p.locator('[data-piece="sniper_m82"]').scroll_into_view_if_needed()
        p.wait_for_function("performance.getEntriesByName('http://localhost/assets/coast.webp').length")
        self.assertNotIn("people.webp", pictures)
        p.fill("#sbSearch", "特警")
        p.wait_for_function("performance.getEntriesByName('http://localhost/assets/people.webp').length")
        self.assertEqual(pictures, {"board.webp", "market.webp", "coast.webp", "people.webp"})

    def test_late_sandbox_response_cannot_override_newer_navigation(self):
        p = self.p
        pending = []
        p.route("**/assets/sandbox.js*", lambda r: pending.append(r))
        with p.expect_request("**/assets/sandbox.js*"):
            p.evaluate("location.hash='sandbox-text'")
        p.evaluate("""() => new Promise(resolve => {
            window.addEventListener('hashchange', () => resolve(), {once:true});
            location.hash='';
        })""")
        pending[0].fulfill(path=INDEX.parent/"assets/sandbox.js", content_type="text/javascript")
        p.wait_for_function("typeof sandboxModule === 'function'")
        self.assertTrue(p.is_visible("#btnSandbox"))
        self.assertFalse(p.is_visible("#sandboxDialog"))
        self.assertFalse(p.is_visible("#viewStatus"))
        p.click("#btnSandbox")
        p.wait_for_selector("#sbGraphic")
        self.assertEqual(len(pending),1)

    def test_each_entry_loads_only_its_own_view_and_caches_it(self):
        p = self.p
        def views():
            return sorted(p.evaluate("""() => performance.getEntriesByType('resource')
                .map(r=>new URL(r.name).pathname.split('/').pop())
                .filter(f=>/^(arena|sandbox)\\.(js|css)$/.test(f))"""))
        self.assertEqual(views(), ["arena.css", "arena.js"])
        p.click("#btnSandbox")
        p.wait_for_selector("#sbGraphic")
        for _ in range(2):
            p.click("#sbClose")
            p.click("#btnSandbox")
            p.wait_for_selector("#sbGraphic")
        self.assertEqual(views(), ["arena.css", "arena.js", "sandbox.css", "sandbox.js"])
        p.goto("http://localhost/?pack=tower#sandbox-text")
        p.wait_for_selector("#sbText")
        self.assertEqual(views(), ["sandbox.css", "sandbox.js"])
        p.click("#sbAdopt")
        self.assertEqual(p.locator("#sbRows tr").count(), 9)
        self.assertIn("风暴队长", self.text("#sbRows"))
        self.assertEqual(views(), ["sandbox.css", "sandbox.js"])
        self.assertEqual(p.locator("main, canvas").count(), 0)
        self.assertFalse(p.evaluate("performance.getEntriesByType('resource').some(r=>r.name.includes('.webp'))"))
        p.click("#sbClose")
        p.wait_for_selector("#btnStart")
        self.assertEqual(p.input_value("#scenario"), "tower")
        self.assertEqual(views(), ["arena.css", "arena.js", "sandbox.css", "sandbox.js"])

    def test_failed_view_download_can_retry_without_losing_either_game(self):
        p = self.p
        p.fill("#seed", "871")
        p.click("#btnStep")
        before = self.text("#logBody")
        p.route("**/assets/sandbox.js*", lambda r: r.abort(), times=1)
        p.click("#btnSandbox")
        p.click("#retryView")
        p.click("#sbStep")
        p.click("#sbClose")
        p.wait_for_selector("#btnStep")
        self.assertEqual(self.text("#logBody"), before)
        self.assertEqual(p.input_value("#seed"), "871")
        p.click("#btnSandbox")
        self.assertEqual(self.text("#sbStepCount"), "1")
        p.route("**/assets/sandbox.css*", lambda r: r.abort(), times=1)
        p.goto("http://localhost/?pack=floe#sandbox-text")
        p.click("#retryView")
        p.wait_for_selector("#sbText")
        self.assertEqual(p.input_value("#sbScene"), "floe")
        self.assertEqual(p.locator("#sbPalette [data-piece]").count(), 158)

    def test_weapon_table_is_created_on_demand_and_drops_nodes_on_close(self):
        p = self.p
        self.assertEqual(p.locator("#dataTableBody tr").count(), 0)
        p.click("#btnOpenData")
        self.assertEqual(p.locator("#dataTableBody tr").count(), 104)
        p.fill("#dataTableSearch","AK-47")
        self.assertIn("AK-47",self.text("#dataTableBody"))
        p.click("#dataDialog [data-close-dialog]")
        p.wait_for_function("document.querySelector('#dataTableBody').childElementCount === 0")
        p.click("#btnOpenData")
        self.assertEqual(p.input_value("#dataTableSearch"),"AK-47")
        self.assertIn("AK-47",self.text("#dataTableBody"))
        p.fill("#jsonPasteArea",json.dumps([{"name":f"unit {n}", "damage":"1D6"} for n in range(480)]))
        p.click("#btnParsePaste")
        self.assertEqual(p.locator("#dataTableBody tr").count(),120)
        p.click("#dataNext")
        self.assertEqual(p.locator("#dataTableBody tr td").first.inner_text(),"121")
        p.fill("#dataTableSearch","unit 479")
        self.assertIn("unit 479",self.text("#dataTableBody"))
        self.assertTrue(p.is_hidden("#dataPages"))

    def test_idle_arena_releases_graphics_and_has_no_permanent_frame_loop(self):
        p = self.p
        p.fill("#seed","47")
        canvas = p.locator("#vfxCanvas")
        self.assertEqual(canvas.evaluate("e=>e.width*e.height"),0)
        active = "()=>document.getAnimations().some(a=>a.animationName==='rotate'&&a.playState==='running')"
        self.assertFalse(p.evaluate(active))
        p.click("#btnStart")
        self.assertTrue(p.evaluate(active))
        p.wait_for_function("document.querySelector('#vfxCanvas').width>0")
        p.click("#btnPause")
        self.assertFalse(p.evaluate(active))
        p.wait_for_function("document.querySelector('#vfxCanvas').width===0",timeout=4500)
        p.click("#btnStep")
        p.click("#btnReset")
        self.assertEqual(canvas.evaluate("e=>e.width*e.height"),0)
        self.assertFalse(p.evaluate(active))

    def test_arena_reuses_surviving_initiative_tokens_and_static_controls(self):
        p = self.p
        p.fill("#seed","1928")
        p.click("#btnStep")
        counts = p.evaluate("""() => {
          const tokens=new Set(initQueue.children);
          const watch=new MutationObserver(()=>{});
          for(const el of document.querySelectorAll('.tool-btn,#scenario,#btnPause,#btnStart,[data-dist]')) {
            watch.observe(el,{childList:true,attributes:true,subtree:true});
          }
          btnStep.click();
          const changes=watch.takeRecords().length;
          watch.disconnect();
          return [changes,[...initQueue.children].filter(t=>!tokens.has(t)).length];
        }""")
        self.assertEqual(counts,[0,0])
        self.assertEqual(p.locator("#initQueue .active").count(),1)
        p.click("#btnFinish")
        self.assertEqual(p.locator(".init-token.active").count(),0)
        self.assertEqual(p.locator(".init-token").count(),p.locator(".unit-card:not(.is-dead)").count())
        self.assertTrue(p.is_enabled(".tool-btn >> nth=0"))
        p.click("#btnReset")
        self.assertEqual(p.locator(".init-token").count(),6)

    def test_seeking_reuses_cards_restores_casualties_and_paints_the_log_once(self):
        p = self.p
        p.fill("#seed","1928")
        result = p.evaluate("""() => {
          const initial=[...document.querySelectorAll('.unit-card')];
          const tokens=new Set(initQueue.children);
          btnStep.click();
          const snapshot=()=>initial.map(c=>[c.classList.contains('is-dead'),
            ...['.hp-text','.ammo-readout','.tag-list','.damage-count'].map(s=>c.querySelector(s).textContent)]);
          const first=snapshot();
          btnFinish.click();
          const last=snapshot(), report=logBody.textContent;
          const watch=new MutationObserver(()=>{});
          watch.observe(logBody,{childList:true});
          function seek(n) {
            reviewStep.value=n;
            reviewStep.dispatchEvent(new Event('change'));
            const inserted=watch.takeRecords().flatMap(r=>[...r.addedNodes]).filter(n=>n.nodeType===1);
            return [inserted.length,logBody.childElementCount];
          }
          const count=seek(1);
          const atFirst=snapshot(), stale=document.querySelectorAll('.float-text,.hit-flash,.recoil-hit,.lunge-left,.lunge-right').length;
          const total=seek(reviewStep.max);
          watch.disconnect();
          return {connected:initial.every(c=>c.isConnected),tokens:[...initQueue.children].every(t=>tokens.has(t)),
                  count,total,first,last,atFirst,atLast:snapshot(),stale,sameLog:report===logBody.textContent};
        }""")
        self.assertTrue(result["connected"] and result["tokens"])
        self.assertEqual(result["stale"],0)
        self.assertNotEqual(result["first"],result["last"])
        self.assertEqual(result["atFirst"],result["first"])
        self.assertEqual(result["atLast"],result["last"])
        self.assertTrue(result["sameLog"])
        for added, visible in [result["count"],result["total"]]:
            self.assertEqual(added,visible)

    def test_rotor_and_vital_bars_animate_without_resizing_the_layout(self):
        p = self.p
        p.emulate_media(reduced_motion="no-preference")
        p.fill("#seed","1928")
        p.click("#btnStart")
        self.assertTrue(p.evaluate("""() => {
          const rotor = document.querySelector('.rotor');
          return rotor.getAnimations().some(a=>a.animationName==='rotate')
            && !rotor.ownerSVGElement;
        }"""))
        p.click("#btnPause")
        self.assertEqual(p.locator(".rotor").evaluate("e=>e.getAnimations().length"),0)
        self.assertFalse(p.locator(".unit-card").evaluate_all(
            "els=>els.some(el=>/box-shadow|border-color/.test(getComputedStyle(el).transitionProperty))"))
        self.assertEqual(p.locator(".ghost,.bar").evaluate_all(
            "els=>[...new Set(els.map(el=>getComputedStyle(el).transitionProperty))]"),["transform"])
        p.emulate_media(reduced_motion="reduce")
        p.click("#btnFinish")
        for row in p.locator(".vital").all():
            fill, value, total = row.evaluate("""e=>[
              e.querySelector('.bar').getBoundingClientRect().width/
                e.querySelector('.track').getBoundingClientRect().width,
              ...e.querySelector('strong').textContent.split('/').map(Number)]""")
            self.assertAlmostEqual(fill,value/total if total else 0,places=3)

    def test_full_motion_keeps_card_animation_local_without_clipping_the_attack(self):
        p=self.p
        p.emulate_media(reduced_motion="no-preference")
        p.fill("#seed","1928")
        def promoted():
            return p.locator(".unit-card").evaluate_all(
                "cards=>cards.filter(c=>getComputedStyle(c).willChange.includes('transform')).length")
        self.assertEqual(promoted(),0)
        p.click("#btnStart")
        p.wait_for_function("document.querySelector('.float-text')")
        self.assertTrue(p.locator(".unit-card.is-dead").evaluate(
            "c=>!getComputedStyle(c).willChange.includes('transform')"))
        self.assertTrue(p.locator(".unit-card").evaluate_all("""cards=>cards.every(c=>{
          const style=getComputedStyle(c);
          return style.contain.includes('layout') && !style.contain.includes('paint')
            && style.overflow==='visible';
        })"""))
        self.assertTrue(0 < promoted() <= 5)
        p.click("#btnPause")
        self.assertEqual(promoted(),0)
        p.click("#btnReset")
        p.select_option("#scenario","swat_ak_vs_shoggoth")
        p.click("#btnStart")
        self.assertEqual(p.locator(".squad .unit-card").count(),6)
        self.assertLessEqual(promoted(),1)
        p.emulate_media(reduced_motion="reduce")
        self.assertEqual(promoted(),0)

    def test_canvas_fits_local_effects_and_honors_live_motion_preference(self):
        p = self.p
        p.emulate_media(reduced_motion="no-preference")
        p.fill("#seed","47")
        p.click("#btnStep")
        p.wait_for_function("vfxCanvas.width>0")
        self.assertTrue(p.evaluate("""() => {
          const v=vfxCanvas.getBoundingClientRect(), s=arenaStage.getBoundingClientRect();
          return v.width*v.height < s.width*s.height*.92 && v.left>=s.left-1 && v.top>=s.top-1
            && v.right<=s.right+1 && v.bottom<=s.bottom+1;
        }"""))
        p.emulate_media(reduced_motion="reduce")
        p.wait_for_function("vfxCanvas.width===0 && vfxCanvas.height===0",timeout=1200)
        p.click("#btnReset")
        p.click("#btnStep")
        p.wait_for_timeout(120)
        self.assertEqual(p.evaluate("vfxCanvas.width*vfxCanvas.height"),0)
        p.emulate_media(reduced_motion="no-preference")
        p.click("#btnReset")
        p.click("#btnStep")
        p.wait_for_function("vfxCanvas.width>0")
        p.click("#btnSandbox")
        self.assertEqual(p.evaluate("vfxCanvas.width*vfxCanvas.height"),0)

    def test_offscreen_arena_releases_effects_and_resumes_without_losing_turns(self):
        p = self.p
        p.emulate_media(reduced_motion="no-preference")
        p.set_viewport_size({"width": 1280, "height": 280})
        p.fill("#seed","47")
        p.click("#btnStep")
        p.wait_for_function("vfxCanvas.width>0")
        p.evaluate("window.scrollTo(0,document.body.scrollHeight)")
        p.wait_for_function("arenaStage.getBoundingClientRect().bottom < 0")
        p.wait_for_function("vfxCanvas.width===0", timeout=1200)
        p.evaluate("btnStep.click()")
        p.wait_for_timeout(100)
        self.assertEqual(p.evaluate("vfxCanvas.width*vfxCanvas.height"), 0)
        self.assertTrue(self.text("#reviewIndex").startswith("2 /"))
        p.locator("#btnStep").scroll_into_view_if_needed()
        p.click("#btnStep")
        p.wait_for_function("vfxCanvas.width>0")
        self.assertTrue(self.text("#reviewIndex").startswith("3 /"))

    def test_tall_arena_limits_cross_screen_volleys_to_visible_height(self):
        p = self.p
        p.set_viewport_size({"width":390, "height":740})
        p.emulate_media(reduced_motion="no-preference")
        p.click("#btnArchive")
        with p.expect_download() as saved:
            p.click("#exportSetup")
        setup = json.loads(saved.value.path().read_text())
        setup.update(seed=47, units=[
            dict(setup["units"][0], team="blue" if i==39 else "red", name=f"守卫 {i}",
                 dex=99 if i==38 else 40, skill=88)
            for i in range(40)
        ])
        p.set_input_files("#importSetup", {
            "name":"tall.json", "mimeType":"application/json", "buffer":json.dumps(setup).encode(),
        })
        p.wait_for_selector("#archiveDialog",state="hidden")
        self.assertGreater(p.evaluate("arenaStage.clientHeight"), 3*740)
        p.click("#btnStep")
        p.wait_for_function("vfxCanvas.width>0")
        self.assertLessEqual(p.evaluate("vfxCanvas.height"), 740+130)
        self.assertTrue(p.evaluate("""() => {
            const rect=vfxCanvas.getBoundingClientRect();
            return rect.bottom>0 && rect.top<innerHeight && vfxCanvas.width<=innerWidth
        }"""))

    def test_large_weapon_source_only_fills_the_editor_while_open(self):
        p = self.p
        p.set_default_timeout(10000)
        p.click("#btnOpenData")
        source = [{"name":f"装备 {i}", "type":f"类型 {i}", "damage":"1D6"} for i in range(2000)]
        p.fill("#jsonPasteArea",json.dumps(source))
        p.click("#btnParsePaste")
        self.assertIn("2000",self.text("#dataDialogStatus"))
        p.keyboard.press("Escape")
        choices = p.locator("#ufWeaponCat option,#ufWeaponSelect option")
        self.assertEqual(choices.count(),0)
        p.click("#btnNewUnit")
        self.assertEqual(p.locator("#ufWeaponCat option").count(),2002)
        self.assertEqual(p.locator("#ufWeaponSelect option").count(),2001)
        p.fill("#ufWeaponSearch","装备 1999")
        self.assertEqual(p.locator("#ufWeaponSelect option").count(),2)
        self.assertEqual(p.input_value("#ufWeaponSelect"),"1999")
        p.click("#unitDialog .dialog-actions [data-close-dialog]")
        p.wait_for_function("!ufWeaponCat.length && !ufWeaponSelect.length && !palette.childElementCount")
        p.click("#btnNewUnit")
        self.assertEqual(p.input_value("#ufWeaponSearch"),"")
        self.assertEqual(p.locator("#ufWeaponSelect option").count(),2001)
        p.select_option("#ufWeaponCat","类型 999")
        self.assertEqual(p.input_value("#ufWeaponSelect"),"999")

    def test_transient_dialog_lists_drop_nodes_and_reopen_with_the_same_data(self):
        p = self.p
        p.set_default_timeout(5000)
        for trigger,body in [("#btnAddRed","#deployOptions"),("#btnExpedition","#expScene")]:
            for _ in range(2):
                p.click(trigger)
                self.assertGreater(p.locator(body+" > *").count(),0)
                p.keyboard.press("Escape")
                p.wait_for_selector(body+" > *",state="detached")
        p.fill("#seed","1928")
        p.click("#btnFinish")
        winner=self.text("#victoryText")
        for trigger,body in [("#btnSummary","#scoreSummary"),("#btnReview","#filmActions"),
                             ("#btnHistory","#recentList")]:
            for _ in range(2):
                p.click(trigger)
                self.assertGreater(p.locator(body+" > *").count(),0)
                p.keyboard.press("Escape")
                p.wait_for_selector(body+" > *",state="detached")
        self.assertEqual(self.text("#victoryText"),winner)

class SandboxTests(BrowserCase):
    def test_small_fight_reuses_live_score_and_skips_untouched_text_rows(self):
        p = self.p
        p.click("#btnSandbox")
        p.click("#sbViewText")
        p.fill("#sbSeed","1928")
        p.click("#sbPrepare")
        # First six actions include a blue wound. No one dies or changes teams.
        check = p.evaluate("""() => {
            const bars = [sbRed, sbBlue].map(team => team.querySelector("i"));
            const totals = [sbRed, sbBlue].map(team => team.querySelector("small"));
            const before = totals.map(n=>n.textContent);
            for (let i=0;i<6;i++) sbStep.click();
            return [bars.every(n=>n.isConnected), totals.every(n=>n.isConnected),
                before[1]!==totals[1].textContent, sbRows.rows[5].cells[1].textContent];
        }""")
        self.assertEqual(check, [True, True, True, "J9"])
        # Rebuilding the view must show exactly the same HP, ammo, positions and flags.
        rows = self.text("#sbRows")
        p.click("#sbViewGraph")
        p.click("#sbViewText")
        self.assertEqual(self.text("#sbRows"),rows)

    def setUp(self):
        super().setUp()
        self.context.set_default_timeout(4800)

    def archive(self):
        with self.p.expect_download() as item:
            self.p.click("#sbExport")
        return json.loads(item.value.path().read_text(encoding="utf-8-sig"))

    def upload(self, data):
        self.p.set_input_files("#sbFile", {"name": "battle.json", "mimeType": "application/json",
                                           "buffer": json.dumps(data, ensure_ascii=False).encode()})

    def apply_cell(self, cell):
        self.p.fill("#sbCell", cell)
        self.p.press("#sbCell", "Enter")

    def test_default_sandbox_links_to_the_artillery_demo_and_undo_restores_my_seed(self):
        p=self.p
        p.click("#btnSandbox")
        p.fill("#sbSeed","173")
        self.assertTrue(p.is_visible("#sbSalvo"))
        p.click("#sbSalvo")
        self.assertEqual(p.input_value("#sbScene"),"salvo")
        self.assertEqual(p.input_value("#sbSeed"),"1928")
        self.assertFalse(p.is_visible("#sbSalvo"))
        p.click("#sbUndo")
        self.assertEqual(p.input_value("#sbScene"),"quay")
        self.assertEqual(p.input_value("#sbSeed"),"173")
        p.click("#sbViewText")
        p.click("#sbSalvo")
        p.click("#sbPrepare")
        self.assertIn("榴弹兵",self.text("#sbUpcoming"))

    def test_blast_aim_uses_the_resolved_tank_damage_and_keeps_the_printed_radius(self):
        p=self.p
        p.goto("http://localhost/?scene=salvo#sandbox-text")
        p.click('#sbRows [data-unit="1"]')
        self.assertIn("10D10/2码",self.text("#sbEquipment"))
        self.assertIn("直击 15D10",self.text("#sbEquipment"))
        p.click("#sbPrepare")
        p.select_option("#sbActor","1")
        self.assertIn("15D10",self.text("#sbAimCell"))
        self.assertIn("爆炸 1 格",self.text("#sbAimCell"))
        p.select_option("#sbActor","2")
        self.assertIn("6D10",self.text("#sbAimCell"))
        self.assertIn("爆炸 2 格",self.text("#sbAimCell"))

    def test_mutual_blast_draw_explains_the_result_including_the_report(self):
        p=self.p
        p.click("#btnSandbox")
        file=self.archive()
        a,b=file["units"][0],file["units"][3]
        a.update(cell="E5",maxHp=12,armor=0,skill=95,dex=95,stance="hold",
                 weapon={"name":"演习炮","damage":"32/2码","attacks":"3"})
        b.update(cell="F5",maxHp=5,armor=0,dex=30,stance="hold")
        file.update(seed=2,version=2,blast="all",walls=[],cover=[],units=[a,b])
        self.upload(file)
        p.click("#sbAcceptImport")
        p.click("#sbFinish")
        self.assertIn("双方全灭",self.text("#sbResult"))
        self.assertIn("误伤 12 HP",self.text("#sbBlastTotals"))
        with p.expect_download() as item:
            p.click("#sbDownloadLog")
        log=item.value.path().read_text(encoding="utf-8-sig")
        self.assertIn("平局（双方全灭）",log)
        self.assertIn("爆炸 1 次 · 误伤 12 HP",log)

    def test_salvo_direct_link_preview_changes_targets_without_firing_or_giving_orders(self):
        p=self.p
        p.goto("http://localhost/?scene=salvo#sandbox")
        self.assertEqual(p.input_value("#sbScene"),"salvo")
        self.assertEqual(p.input_value("#sbBlast"),"all")
        p.click("#sbPrepare")
        self.assertEqual(self.text("#sbRound"),"开战前")
        self.assertIn("榴弹兵",self.text("#sbUpcoming"))
        self.assertEqual(p.locator("#sbUpcoming button").first.get_attribute("data-unit"),"0")
        self.assertIn("H5",self.text("#sbAim"))
        self.assertIn("友军 1",self.text("#sbAim"))
        self.assertTrue(p.is_visible('#sbGrid [data-cell=G5].sb-risk'))
        self.assertTrue(p.is_visible('#sbGrid [data-cell=H5].sb-impact'))
        p.click("#sbSuggest")
        self.assertEqual(p.input_value("#sbTarget"),"5")
        self.assertIn("友军 0",self.text("#sbAim"))
        self.assertIn("敌军 5",self.text("#sbAim"))
        self.assertEqual(p.locator('#sbGrid .sb-risk').count(),0)
        self.assertTrue(p.is_visible('#sbGrid [data-cell=I5].sb-impact'))
        p.click('#sbGrid [data-cell=H5]')
        self.assertEqual(p.input_value("#sbTarget"),"4")
        self.assertIn("友军 1",self.text("#sbAim"))
        p.select_option("#sbTarget","5")
        self.assertIn("I5",self.text("#sbAim"))
        self.assertEqual(self.archive()['progress'],{'step':0,'limit':0,'orders':[]})
        p.click("#sbFinish")
        self.assertIn("蓝方获胜",self.text("#sbResult"))
        self.assertIn("误伤",self.text("#sbBlasts"))
        p.fill("#sbSeek","0")
        p.select_option("#sbOrder","focus")
        p.click("#sbSuggest")
        p.click("#sbIssue")
        p.click("#sbStep")
        self.assertIn("I5",self.text("#sbNow"))
        self.assertIn("波及",self.text("#sbNow"))
        self.assertIn("−3 HP",p.get_attribute('#sbGrid [data-cell=H5]','aria-label'))
        self.assertEqual(p.locator("#sbUpcoming button").first.get_attribute("data-unit"),"3")
        self.assertEqual(p.locator("#sbGrid .sb-splash").count(),5)
        p.click("#sbFinish")
        self.assertIn("红方获胜",self.text("#sbResult"))
        self.assertIn("13 回合",self.text("#sbResult"))
        with p.expect_download() as item:
            p.click("#sbDownloadLog")
        log=item.value.path().read_text(encoding="utf-8-sig")
        self.assertIn("波及",log)
        self.assertIn("I5",log)
        self.assertIn("爆炸",log)
        changed=self.archive()
        self.assertEqual(len(changed['progress']['orders']),1)
        p.click("#sbBlasts [data-seek]")
        self.assertIn("波及",self.text("#sbNow"))
        p.click("#sbViewText")
        self.upload(changed)
        p.click("#sbAcceptImport")
        self.assertIn("红方获胜",self.text("#sbResult"))
        self.assertEqual(self.archive(),changed)

    def test_text_blast_preview_and_damage_apply_to_every_row_while_staying_image_free(self):
        p=self.p
        p.goto("http://localhost/?scene=salvo#sandbox-text")
        self.assertEqual(p.input_value("#sbScene"),"salvo")
        p.click("#sbPrepare")
        self.assertIn("G5",self.text("#sbAim"))
        self.assertNotIn("金色",self.text("#sbNow"))
        self.assertIn("榴弹兵",self.text("#sbUpcoming"))
        p.click("#sbStep")
        self.assertIn("误伤",self.text("#sbNow"))
        self.assertIn("5/12",self.text("#sbRows tr:nth-child(4)"))
        self.assertIn("27/31",self.text("#sbRows tr:nth-child(6)"))
        self.assertIn("4/13",self.text("#sbRows tr:nth-child(7)"))
        self.assertFalse(p.evaluate("performance.getEntriesByType('resource').some(e=>e.name.includes('.webp'))"))
        p.click("#sbBack")
        self.assertIn("12/12",self.text("#sbRows tr:nth-child(4)"))
        p.click("#sbViewGraph")
        p.click("#sbStep")
        self.assertIn("5/12",p.get_attribute('#sbGrid [data-cell=G5]','aria-label').replace(" ",""))
        p.click("#sbViewText")
        self.assertIn("5/12",self.text("#sbRows tr:nth-child(4)"))

    def test_area_rules_undo_and_import_do_not_reinterpret_old_saves(self):
        p=self.p
        p.click("#btnSandbox")
        original=self.archive()
        self.assertNotIn("blast",original)
        p.click("#sbRules")
        self.assertEqual(p.locator("#sbBlast").count(),1)
        p.select_option("#sbBlast","enemy")
        self.assertEqual(self.archive()['blast'],"enemy")
        p.select_option("#sbBlast","all")
        p.click("#sbUndo")
        self.assertEqual(p.input_value("#sbBlast"),"enemy")
        p.click("#sbRedo")
        self.assertEqual(p.input_value("#sbBlast"),"all")
        updated=self.archive()
        self.upload({**updated,"blast":"broken"})
        p.wait_for_selector("#sbMsg")
        self.assertFalse(p.is_visible("#sbConfirm"))
        self.assertEqual(self.archive(),updated)
        self.upload(original)
        p.click("#sbAcceptImport")
        self.assertEqual(self.archive(),original)
        self.assertEqual(p.input_value("#sbBlast"),"off")

    def test_salvo_mobile_shows_the_risk_before_scrolling_and_reset_forgets_the_old_aim(self):
        p=self.p
        p.set_viewport_size({"width":360,"height":760})
        p.goto("http://localhost/?scene=salvo#sandbox")
        p.click("#sbPrepare")
        def fits():
            return p.evaluate("""() => {
              sandboxDialog.scrollTop=0;
              return sbAimNote.getBoundingClientRect().bottom <= document.querySelector('.sb-footer').getBoundingClientRect().top;
            }""")
        with self.subTest("before scrolling"):
            self.assertTrue(fits())
        p.click("#sbSuggest")
        self.assertEqual(p.input_value("#sbTarget"),"5")
        p.click("#sbReset")
        p.click("#sbPrepare")
        self.assertEqual(p.input_value("#sbTarget"),"4")
        self.assertIn("友军 1",self.text("#sbAim"))
        self.assertTrue(fits())

    def test_salvo_fits_small_screens_with_order_and_area_controls(self):
        p=self.p
        p.goto("http://localhost/?scene=salvo#sandbox")
        self.assertEqual(p.input_value("#sbScene"),"salvo")
        p.click("#sbRules")
        for setup in (True,False):
            if not setup:
                p.click("#sbPrepare")
            for width in (320,360,390,480,768,912,1100,1366):
                p.set_viewport_size({"width":width,"height":800})
                for sel in ["#sandboxDialog",".sb-main","#sbPanel","#sbRuleset" if setup else "#sbCommand"]:
                    self.assertTrue(p.locator(sel).evaluate("e=>e.scrollWidth<=e.clientWidth+1"),(width,sel))
        p.emulate_media(reduced_motion="reduce")
        p.click("#sbStep")
        self.assertEqual(p.locator(".sb-fx *").count(),0)
        self.assertIn("误伤",self.text("#sbLog"))

    def test_theme_search_and_deployment_survive_view_switch_and_import(self):
        p = self.p
        p.click("#btnSandbox")
        p.select_option("#sbScene", "empty")
        self.assertEqual(p.locator("#sbPalette [data-piece]").count(),158)
        p.click('#sbFilter [data-deploy-group="new"]')
        self.assertEqual(p.locator("#sbPalette [data-piece]").count(),36)
        p.select_option("#sbPack","shoal")
        p.fill("#sbSearch","信号枪")
        self.assertEqual(p.locator("#sbPalette [data-piece]").count(),1)
        p.click('[data-piece="keeper"]')
        p.click('[data-cell="B3"]')
        p.click("#sbViewText")
        self.assertEqual(p.input_value("#sbSearch"),"信号枪")
        self.assertEqual(p.locator("#sandboxDialog .portrait-art").count(),0)
        p.click('[data-side="blue"]')
        p.fill("#sbSearch","眩晕")
        p.click('[data-piece="lantern_eel"]')
        self.apply_cell("G3")
        before=self.archive()
        self.assertEqual([(u["team"],u["name"],u["range"],u["stride"]) for u in before["units"]],
                         [("red","守灯人",5,3),("blue","灯脊鳗",4,4)])
        p.click("#sbViewGraph")
        self.assertEqual(p.get_attribute('[data-piece="lantern_eel"]','aria-pressed'),"true")
        self.assertEqual(p.locator("#sbGrid .portrait-art").count(),2)
        p.click("#sbFinish")
        end=self.archive()
        p.click("#sbReset")
        p.select_option("#sbScene","masque")
        self.assertEqual(p.locator("#sbGrid .sb-token").count(),9)
        self.upload(end)
        p.click("#sbAcceptImport")
        self.assertEqual(self.archive(),end)

    def test_full_reserve_layout_reverses_the_beacon_result_with_one_tactic(self):
        p=self.p
        p.click("#btnSandbox")
        p.set_input_files("#sbFile",ROOT/"docs/sandbox-36.json")
        p.click("#sbAcceptImport")
        self.assertEqual(p.locator("#sbGrid .portrait-art.reserve").count(),36)
        p.click("#sbFinish")
        self.assertIn("红方获胜",self.text("#sbResult"))
        self.assertIn("7 比 3",self.text("#sbResult"))
        p.click("#sbReset")
        p.click("#sbViewText")
        p.select_option("#sbBlueTactic","strongest")
        p.click("#sbFinish")
        self.assertEqual(p.locator("#sbRows tr").count(),36)
        self.assertIn("蓝方获胜",self.text("#sbResult"))
        self.assertIn("5 比 6",self.text("#sbResult"))

    def test_switch_live_and_rewind_without_rerolling(self):
        p = self.p
        p.click("#btnSandbox")
        p.wait_for_selector("#sandboxDialog[open] #sbGraphic")
        self.assertEqual(p.locator("#sbGrid [data-cell]").count(), 135)
        self.assertEqual(p.locator("#sbGrid .sb-token").count(), 7)
        p.fill("#sbSeed", "0")
        p.click("#sbStep")
        self.assertEqual(self.text("#sbStepCount"), "1")
        before = self.archive()
        self.assertEqual(before["seed"], 0)
        p.click("#sbViewText")
        self.assertTrue(p.is_visible("#sbText"))
        self.assertEqual(p.locator("#sbGrid, #sandboxDialog .portrait, #sandboxDialog svg:visible").count(), 0)
        self.assertEqual(self.archive(), before)
        p.click("#sbRun")
        p.wait_for_function("Number(sbStepCount.innerText)>=2")
        p.click("#sbViewGraph")
        self.assertEqual(self.text("#sbRun").strip(), "暂停")
        count = int(self.text("#sbStepCount"))
        p.wait_for_function("n=>Number(sbStepCount.innerText)>n", arg=count)
        p.click("#sbRun")
        p.click("#sbFinish")
        end = self.archive()
        self.assertGreater(end["progress"]["step"], count)
        result = self.text("#sbResult")
        self.assertTrue(result)
        p.click("#sbViewText")
        self.assertEqual(self.text("#sbResult"), result)
        p.fill("#sbSeek", "1")
        self.assertEqual(self.text("#sbStepCount"), "1")
        p.click("#sbFinish")
        self.assertEqual(self.archive(), end)
        self.assertEqual(self.text("#sbResult"), result)
        p.click("#sbReset")
        self.assertEqual(self.text("#sbStepCount"), "0")
        self.assertNotIn("progress", self.archive())

    def test_deploy_edit_move_copy_obstacles_and_undo(self):
        p = self.p
        p.click("#btnSandbox")
        p.select_option("#sbScene", "empty")
        p.click("#sbStep")
        self.assertIn("双方", self.text("#sbMsg"))
        p.click('[data-piece="ghoul"]')
        p.click('[data-cell="C2"]')
        p.click('[data-side="blue"]')
        p.click('[data-piece="byakhee"]')
        p.click('[data-cell="M5"]')
        p.click('[data-tool="wall"]')
        p.click('[data-cell="H3"]')
        p.click('[data-tool="cover"]')
        p.click('[data-cell="C2"]')
        p.click('[data-tool="select"]')
        p.click('[data-cell="C2"]')
        self.assertGreater(p.locator("#sbGrid .sb-walk").count(), 0)
        p.fill("#sbName", "裂口")
        p.fill("#sbStride", "4")
        p.select_option("#sbStance", "rush")
        p.click("#sbSaveUnit")
        p.click('[data-cell="D2"]')
        p.click("#sbCopy")
        p.click('[data-cell="A5"]')
        data = self.archive()
        self.assertEqual(data["walls"], ["H3"])
        self.assertEqual(data["cover"], ["C2"])
        self.assertEqual([u["cell"] for u in data["units"]], ["D2", "M5", "A5"])
        self.assertEqual(data["units"][0]["name"], "裂口")
        self.assertEqual(data["units"][2]["stride"], 4)
        self.assertEqual(data["units"][2]["stance"], "rush")
        p.click("#sbUndo")
        self.assertEqual(p.locator(".sb-token").count(), 2)
        p.click("#sbRedo")
        self.assertEqual(self.archive(), data)
        p.click('[data-tool="erase"]')
        p.click('[data-cell="A5"]')
        p.click('[data-cell="H3"]')
        self.assertEqual(self.archive()["walls"], [])
        self.assertEqual(p.locator(".sb-token").count(), 2)

    def test_no_graphics_text_only_match_and_order_roundtrip(self):
        p = self.context.new_page()
        self.p = p
        p.goto("http://localhost/#sandbox-text")
        self.assertTrue(p.is_visible("#sandboxDialog[open] #sbText"))
        self.assertEqual(p.locator(".unit-card, #sbGrid, .portrait, svg:visible, img:visible, canvas:visible").count(), 0)
        self.assertEqual(p.locator("canvas").count(), 0)
        p.select_option("#sbScene", "empty")
        p.select_option("#sbMode", "control")
        p.click('[data-tool="wall"]')
        self.apply_cell("h2")
        self.assertIn("据点", self.text("#sbMsg"))
        self.apply_cell("H1")
        p.click('[data-piece="ghoul"]')
        self.apply_cell("b5")
        p.click('[data-side="blue"]')
        p.click('[data-piece="deep_one"]')
        self.apply_cell("N5")
        self.assertIn("B5", self.text("#sbText"))
        self.assertIn("H1", self.text("#sbText"))
        p.click("#sbStep")
        p.select_option("#sbActor", "0")
        p.select_option("#sbOrder", "move")
        p.fill("#sbOrderCell", "h8")
        p.click("#sbIssue")
        p.click("#sbStep")
        p.select_option("#sbActor", "1")
        p.select_option("#sbOrder", "stance")
        p.select_option("#sbOrderStance", "hold")
        p.click("#sbIssue")
        p.click("#sbFinish")
        data = self.archive()
        self.assertEqual([(o["slot"],o["type"]) for o in data["progress"]["orders"]], [(0,"move"),(1,"stance")])
        result = self.text("#sbResult")
        with p.expect_download() as item:
            p.click("#sbDownloadLog")
        log = item.value.path().read_text(encoding="utf-8-sig")
        self.assertIn("H8", log)
        self.assertIn("固守", log)
        self.assertIn("1928", log)
        p.fill("#sbSeek", "1")
        save = self.archive()
        p.click("#sbReset")
        p.select_option("#sbScene", "siege")
        self.upload(save)
        p.click("#sbAcceptImport")
        self.assertEqual(self.archive(), save)
        p.click("#sbFinish")
        self.assertEqual(self.text("#sbResult"), result)
        self.assertEqual(self.archive(), data)
        p.fill("#sbSeek", "1")
        p.select_option("#sbActor", "0")
        p.select_option("#sbOrder", "focus")
        p.select_option("#sbTarget", "1")
        p.click("#sbIssue")
        branch = self.archive()["progress"]
        self.assertEqual(branch["limit"], 1)
        self.assertEqual([o["type"] for o in branch["orders"]], ["move","focus"])
        p.click("#sbClose")
        p.wait_for_selector(".unit-card")
        self.assertEqual(p.locator(".unit-card").count(), 6)
        p.click("#btnSandbox")
        self.assertEqual(self.archive()["progress"], branch)

    def test_bad_save_is_non_destructive_custom_names_safe_and_close_pauses(self):
        p = self.p
        p.click("#btnSandbox")
        base = self.archive()
        self.upload(dict(base, walls=["B3"]))
        p.wait_for_selector("#sbMsg.hint-err")
        self.assertTrue(p.is_hidden("#sbAcceptImport"))
        self.assertEqual(self.archive(), base)
        base["units"][0]["name"] = '<img src=x onerror="alert(1)">'
        self.upload(base)
        p.click("#sbCancelImport")
        self.assertNotEqual(self.archive(), base)
        self.upload(base)
        p.click("#sbAcceptImport")
        p.click('[data-cell="B3"]')
        self.assertEqual(p.input_value("#sbName"),base["units"][0]["name"])
        p.click("#sbViewText")
        self.assertIn(base["units"][0]["name"], self.text("#sbText"))
        p.click("#sbRun")
        p.wait_for_function("Number(sbStepCount.innerText)>=1")
        p.keyboard.press("Escape")
        p.wait_for_selector("#sandboxDialog", state="hidden")
        p.click("#btnSandbox")
        before = self.archive()
        p.wait_for_timeout(1100)
        self.assertEqual(self.archive(), before)
        self.assertNotEqual(self.text("#sbRun"), "暂停")
        p.click("#sbFinish")
        self.assertEqual(p.locator("#sandboxDialog img").count(), 0)

    def test_adopt_arena_does_not_mutate_or_resume_it(self):
        p = self.p
        p.fill("#seed", "20")
        p.select_option("#redTactic","weakest")
        p.click("#btnStart")
        p.click("#btnSandbox")
        p.click("#sbAdopt")
        data = self.archive()
        self.assertEqual(len(data["units"]), 6)
        self.assertEqual(data["tactics"]["red"], "weakest")
        self.assertEqual(data["seed"], 20)
        p.click("#sbFinish")
        p.click("#sbClose")
        self.assertIn("继续",self.text("#btnPause"))
        self.assertEqual(p.input_value("#seed"), "20")
        self.assertEqual(p.input_value("#scenario"), "harbor")
        self.assertEqual(p.locator(".unit-card").count(), 6)

    def test_small_and_large_layouts_and_reduced_motion(self):
        p = self.p
        p.emulate_media(reduced_motion="reduce")
        for width,height in [(320,600),(390,844),(768,900),(920,660),(1366,768),(1920,1080)]:
            with self.subTest(width=width):
                p.set_viewport_size({"width":width,"height":height})
                self.assertLessEqual(p.evaluate("document.documentElement.scrollWidth"),width)
                p.click("#btnSandbox")
                for mode in ("Graph","Text"):
                    p.click("#sbView"+mode)
                    self.assertTrue(p.evaluate("sandboxDialog.scrollWidth<=sandboxDialog.clientWidth+1"))
                    self.assertTrue(p.is_visible("#sbRun"))
                    if mode=="Graph":
                        self.assertTrue(p.is_visible('[data-cell="O9"]'))
                        if width>=920 and height>=720:
                            self.assertTrue(p.evaluate("sandboxDialog.scrollHeight<=sandboxDialog.clientHeight+1"))
                p.click("#sbViewGraph")
                p.click("#sbStep")
                self.assertFalse(p.evaluate("sandboxDialog.getAnimations({subtree:true}).some(a=>a.effect.target.closest('#sbGrid'))"))
                p.click("#sbReset")
                p.click("#sbClose")
                p.wait_for_selector("#sandboxDialog",state="hidden")

    def test_sandbox_batch_examples_use_matching_seeds_without_mutating_the_board(self):
        p = self.p
        p.click("#btnSandbox")
        p.fill("#sbSeed", "0")
        base = self.archive()
        p.click("#sbSample")
        p.wait_for_selector("[data-example=blue]")
        self.assertIn("红胜 56%", self.text("#sbOdds"))
        self.assertIn("蓝胜 44%", self.text("#sbOdds"))
        self.assertEqual(self.archive(),base)
        p.click("#sbViewText")
        p.click("[data-example=blue]")
        sample = self.archive()
        self.assertEqual(sample["seed"],3)
        self.assertEqual(sample["progress"]["step"],0)
        self.assertGreater(sample["progress"]["limit"],5)
        p.click("#sbFinish")
        self.assertIn("蓝方获胜",self.text("#sbResult"))
        p.click("#sbReset")
        p.click("#sbUndo")
        self.assertEqual(self.archive(),base)
        p.click("#sbSample")
        p.select_option("#sbScene","signal")
        p.wait_for_timeout(450)
        self.assertTrue(p.is_hidden("#sbOdds"))
        self.assertEqual(self.archive()["scene"],"signal")
        p.select_option("#sbScene","empty")
        p.click("#sbSample")
        self.assertIn("双方",self.text("#sbMsg"))

    def test_drag_keyboard_and_first_orders_work_without_playback(self):
        p = self.p
        p.click("#btnSandbox")
        p.drag_and_drop('[data-cell="C5"]','[data-cell="D4"]')
        self.assertEqual(self.archive()["units"][1]["cell"],"D4")
        p.click('[data-tool="cover"]')
        p.focus('[data-cell="F1"]')
        p.keyboard.press("ArrowLeft")
        p.keyboard.press("ArrowDown")
        p.keyboard.press("ArrowLeft")
        p.keyboard.press("Enter")
        self.assertIn("D2", self.archive()["cover"])
        p.click("#sbPrepare")
        self.assertEqual(self.text("#sbStepCount"), "0")
        p.click('[data-cell="D4"]')
        p.click('[data-cell="D5"]')
        p.click("#sbIssue")
        p.select_option("#sbActor", "0")
        p.select_option("#sbOrder","focus")
        p.click('[data-cell="M5"]')
        p.click("#sbIssue")
        orders = self.archive()["progress"]["orders"]
        self.assertEqual(orders,[{"step":0,"slot":1,"type":"move","cell":"D5"},
                                 {"step":0,"slot":0,"type":"focus","target":6}])
        p.click("#sbViewText")
        p.click("#sbFinish")
        self.assertEqual(self.archive()["progress"]["orders"], orders)

    def test_invalid_inputs_and_view_changes_preserve_unsubmitted_fields(self):
        p = self.p
        p.click("#btnSandbox")
        p.click('[data-cell="B3"]')
        p.fill("#sbName", "未保存")
        p.click("#sbViewText")
        self.assertEqual(p.input_value("#sbName"), "未保存")
        p.click("#sbSaveUnit")
        p.click("#sbDeselect")
        p.click('[data-tool="wall"]')
        self.apply_cell("C10")
        self.assertIn("坐标", self.text("#sbMsg"))
        self.assertNotIn("C1", self.archive()["walls"])
        p.fill("#sbSeed", "12345678900")
        p.click("#sbRun")
        self.assertIn("种子", self.text("#sbMsg"))
        self.assertEqual(self.text("#sbStepCount"),"0")
        p.fill("#sbSeed", "4294967295")
        p.click("#sbRules")
        p.check('[data-rule="pulpHp"]')
        p.select_option("#sbRedDice", "-2")
        p.click("#sbPrepare")
        self.assertIn("24/24", self.text("#sbRows"))
        self.assertIn("未保存", self.text("#sbRows"))
        data = self.archive()
        self.assertEqual(data["rules"]["redDice"],-2)
        self.assertEqual(data["seed"],4294967295)

    def test_local_files_without_storage_switch_and_return_to_the_arena(self):
        # HTML and local assets come from disk. Block the network as well.
        self.context.set_offline(True)
        p = self.p = self.context.new_page()
        p.add_init_script("""Object.defineProperty(window,'localStorage',{
            get(){throw new DOMException('blocked','SecurityError')}
        })""")
        p.goto("http://localhost/#sandbox-text")
        self.assertTrue(p.is_visible("#sbText"))
        p.click("#sbPrepare")
        p.click("#sbStep")
        p.click("#sbViewGraph")
        self.assertEqual(self.text("#sbStepCount"), "1")
        self.assertEqual(p.locator("#sbGrid [data-cell]").count(),135)
        p.click("#sbFinish")
        data = self.archive()
        self.assertEqual(data["progress"]["step"],30)
        p.click("#sbViewText")
        self.assertEqual(self.archive(),data)
        p.click("#sbClose")
        p.wait_for_selector(".unit-card")
        p.click("#btnOpenData")
        self.assertEqual(p.locator("#dataTableBody tr").count(),104)
        p.keyboard.press("Escape")
        p.click("#btnFinish")
        self.assertTrue(self.text("#victoryText"))

    def test_forty_units_stalemate_bounds_the_log_and_rebuilds_it_from_a_small_save(self):
        p = self.p
        p.click("#btnSandbox")
        data = self.archive()
        unit = data["units"][0]
        data["cover"] = []
        data["walls"] = [f"H{n}" for n in range(1,10)]
        data["units"] = [
            dict(unit, team=team, name=f"守卫{i}", range=1, cell=letters[i//9]+str(i%9+1))
            for team,letters in (("red","ABC"),("blue","ONM")) for i in range(20)
        ]
        self.upload(data)
        p.click("#sbAcceptImport")
        self.assertEqual(p.locator(".sb-token").count(),40)
        p.click('[data-piece="ghoul"]')
        p.click('[data-cell="F1"]')
        self.assertIn("40",self.text("#sbMsg"))
        p.click("#sbSample")
        p.wait_for_selector("[data-example=draw]",timeout=12000)
        self.assertIn("平局 100%", self.text("#sbOdds"))
        p.click("#sbFinish")
        self.assertEqual(self.text("#sbStepCount"),"1600")
        self.assertEqual(p.locator("#sbLog li").count(),40)
        self.assertIn("回合上限",self.text("#sbResult"))
        save = self.archive()
        self.assertEqual(save["progress"],{"step":1600,"limit":1600,"orders":[]})
        self.assertNotIn("events",save)
        p.fill("#sbSeek","500")
        p.click("#sbViewText")
        self.assertEqual(p.locator("#sbRows tr").count(),40)
        self.assertEqual(self.text("#sbStepCount"),"500")
        self.upload(save)
        p.click("#sbAcceptImport")
        self.assertEqual(self.text("#sbStepCount"),"1600")
        self.assertEqual(p.locator("#sbLog li").count(),40)
        with p.expect_download() as report:
            p.click("#sbDownloadLog")
        lines=report.value.path().read_text(encoding="utf-8-sig").splitlines()
        self.assertEqual(sum(line.startswith("第 ") for line in lines),1600)

    def test_documented_beacon_branch_in_both_views(self):
        p = self.p
        p.click("#btnSandbox")
        p.set_input_files("#sbFile",ROOT/"docs"/"sandbox-1928.json")
        p.click("#sbAcceptImport")
        self.assertEqual(self.text("#sbStepCount"),"9")
        p.click("#sbFinish")
        self.assertIn("红方获胜（全歼）",self.text("#sbResult"))
        p.fill("#sbSeek","9")
        p.click('[data-cell="H2"]')
        p.click("#sbViewText")
        self.assertEqual(p.input_value("#sbActor"),"3")
        p.fill("#sbOrderCell","H5")
        p.click("#sbIssue")
        p.click("#sbViewGraph")
        self.assertEqual(p.locator(".sb-dest").get_attribute("data-cell"),"H5")
        p.click("#sbFinish")
        self.assertIn("蓝方获胜（据点达标）",self.text("#sbResult"))
        self.assertIn("4 比 6", self.text("#sbResult"))

    def test_steps_reuse_tokens_and_options_and_leave_setup_controls_alone(self):
        p = self.p
        p.click("#btnSandbox")
        p.fill("#sbSeed","1928")
        p.click("#sbPrepare")
        # The first six moves include a hit and several changes in position, with no deaths.
        checks = p.evaluate("""() => {
          const tokens = [...sbGrid.querySelectorAll('.sb-token')];
          const options = [...sbActor.options, ...sbTarget.options];
          const setup = new MutationObserver(()=>{});
          for (const el of [sbSeed,sbRedTactic,sbBlueTactic,sbRandom,sbBrush,sbMapbar,sbGoal]) {
            setup.observe(el,{attributes:true,childList:true});
          }
          for (let i=0;i<6;i++) sbStep.click();
          const result = [tokens.filter(t=>!t.isConnected).length,
            options.filter(o=>!o.isConnected).length, setup.takeRecords().length];
          setup.disconnect();
          return result;
        }""")
        self.assertEqual(checks, [0,0,0])
        self.assertEqual(self.text("#sbStepCount"),"6")
        self.assertEqual(self.text('[data-cell="J9"] .sb-token b'),"B3")
        self.assertIn("J9", self.text("#sbActor option[value='5']"))
        self.assertIn("J9", self.text("#sbTarget option[value='5']"))
        self.assertNotEqual(p.locator('[data-cell="J9"] .sb-token i').evaluate(
            "e=>e.style.getPropertyValue('--hp')"), "100%")
        p.click("#sbViewText")
        self.assertIn("J9",self.text("#sbRows tr:nth-child(6)"))
        self.assertEqual(p.locator(".sb-token").count(),0)
        p.click("#sbBack")
        p.click("#sbViewGraph")
        self.assertEqual(self.text('[data-cell="M5"] .sb-token b'),"B4")
        p.click("#sbStep")
        self.assertEqual(self.text('[data-cell="K5"] .sb-token b'),"B4")

    def test_text_step_updates_without_scheduling_animations(self):
        p = self.p
        p.click("#btnSandbox")
        p.click("#sbViewText")
        p.click("#sbStep")
        # Force style resolution on both sides of the log prepend, as in two separate frames.
        animations = p.evaluate("""() => {
          void sbLog.offsetHeight;
          sbStep.click();
          return sbLog.getAnimations({subtree:true}).map(a=>a.transitionProperty);
        }""")
        self.assertEqual(animations, [])
        self.assertEqual(self.text("#sbLog li:first-child b"),"#2")
        self.assertEqual(self.text("#sbLog li:last-child b"),"#1")

    def test_map_effects_are_local_transient_and_removed_on_view_switch(self):
        p = self.p
        p.emulate_media(reduced_motion="no-preference")
        p.click("#btnSandbox")
        p.fill("#sbSeed","1928")
        # Check during the animation, without waiting a frame or depending on CPU speed.
        shot = p.evaluate("""() => {
          sbStep.click();
          const board = sbGrid.getBoundingClientRect();
          const svg = sbGrid.querySelector('polyline').ownerSVGElement;
          const rect = svg.getBoundingClientRect();
          const moving = sbGrid.getAnimations({subtree:true}).some(a=>a.effect.target.matches('.sb-token'));
          sbStep.click();
          const label = sbGrid.querySelector('text');
          const outcome = [moving,rect.width>0 && rect.width<board.width,rect.height<board.height,
            !!sbGrid.querySelector('.sb-fx path'),!!label?.textContent,
            label?.ownerSVGElement.getBoundingClientRect().width < board.width/2];
          sbViewText.click();
          return outcome;
        }""")
        self.assertEqual(shot,[True]*6)
        self.assertEqual(p.locator("#sbGrid,.sb-fx").count(),0)
        p.click("#sbViewGraph")
        p.click("#sbStep")
        p.wait_for_function("!sbGrid.querySelector('.sb-fx *')")
        self.assertEqual(self.text("#sbStepCount"),"3")

    def test_multiple_orders_for_one_step_rebuild_in_reverse_chronological_order(self):
        p = self.p
        p.click("#btnSandbox")
        p.click("#sbViewText")
        data = self.archive()
        orders = [dict(step=0,slot=0,type="stance",stance="hold")]
        orders += [dict(step=1,slot=0,type="stance",stance="rush" if n%2 else "hold") for n in range(45)]
        data["progress"] = dict(step=0,limit=2,orders=orders)
        self.upload(data)
        p.click("#sbAcceptImport")
        self.assertEqual(self.text("#sbOrderCount"),"指令 1")
        self.assertEqual(p.locator("#sbLog li").count(),1)
        p.click("#sbStep")
        self.assertEqual(self.text("#sbOrderCount"),"指令 46")
        self.assertEqual(p.locator("#sbLog li").count(),40)
        self.assertIn("固守",self.text("#sbLog li:first-child"))
        self.assertIn("突进",self.text("#sbLog li:nth-child(2)"))
        log=self.text("#sbLog")
        p.click("#sbStep")
        self.assertEqual(self.text("#sbLog li:first-child b"),"#2")
        p.click("#sbBack")
        self.assertEqual(self.text("#sbLog"),log)
        p.click("#sbBack")
        self.assertEqual(self.text("#sbOrderCount"),"指令 1")
        self.assertEqual(p.locator("#sbLog li").count(),1)

    def test_sound_sleeps_after_last_effect_and_releases_on_mute_or_text(self):
        p = self.p = self.context.new_page()
        p.add_init_script("""window.contexts = [];
          window.AudioContext = class extends AudioContext {
            constructor(...args) { super(...args); contexts.push(this); }
          };""")
        p.goto("http://localhost/#sandbox-text")
        p.click("#sbStep")
        self.assertEqual(p.evaluate("contexts.length"),0)
        p.click("#sbViewGraph")
        p.click("#sbStep")  # Attack
        p.wait_for_function("contexts[0]?.state==='running'")
        p.wait_for_function("contexts[0].state==='suspended'")
        p.click("#sbStep")
        p.click("#sbStep")  # Another attack wakes the same device.
        p.wait_for_function("contexts[0].state==='running'")
        self.assertEqual(p.evaluate("contexts.length"),1)
        p.click("#sbViewText")
        p.wait_for_function("contexts[0].state==='closed'")
        self.assertEqual(self.text("#sbStepCount"),"4")
        p.click("#sbViewGraph")
        p.click("#sbRun")
        p.wait_for_function("contexts[1]?.state==='running'")
        p.click("#sbSound")
        p.wait_for_function("contexts[1].state==='closed'")
        self.assertEqual(p.get_attribute("#sbSound","aria-pressed"),"false")
        p.click("#sbClose")
        p.wait_for_selector(".unit-card")
        self.assertEqual(p.get_attribute("#btnSound","aria-pressed"),"false")

    def test_active_theme_comes_first_without_limiting_deployment_or_reassigning_units(self):
        p=self.p
        p.goto("http://localhost/?pack=tower#sandbox-text")
        options=p.locator("#sbPalette [data-piece]")
        self.assertEqual(options.count(),158)
        self.assertEqual(options.first.get_attribute("data-piece"),"captain")
        options.last.scroll_into_view_if_needed()
        self.assertGreater(p.eval_on_selector("#sbPanel","n=>n.scrollTop"),0)
        p.select_option("#sbScene","eclipse")
        self.assertEqual(p.eval_on_selector("#sbPanel","n=>n.scrollTop"),0)
        self.assertEqual(options.first.get_attribute("data-piece"),"watchman")
        p.click("#sbViewGraph")
        self.assertEqual(options.first.get_attribute("data-piece"),"watchman")
        p.set_viewport_size({"width":360,"height":736})
        options.last.scroll_into_view_if_needed()
        self.assertGreater(p.eval_on_selector("#sbPalette","n=>n.scrollTop"),0)
        p.select_option("#sbScene","market")
        self.assertEqual(p.eval_on_selector("#sbPalette","n=>n.scrollTop"),0)
        self.assertEqual(options.first.get_attribute("data-piece"),"butcher")
        p.click("#sbClose")
        p.click("#btnAddRed")
        self.assertEqual(p.locator("#deployOptions .deck-label").all_text_contents()[:9],["雷暴电塔"]*9)
        p.locator("#deployOptions [data-preset]").first.click()
        p.fill("#deploySearch","电塔 全自动")
        self.assertEqual(p.locator("#deployOptions [data-preset]").count(),2)
        p.locator("#deployOptions [data-preset]").last.click()
        p.click("#deployDialog .btn-go")
        self.assertEqual(p.locator("#redCards .card-name").all_text_contents()[-2:],
                         ["风暴队长 #2","电台机枪手 #2"])

    def test_expanded_deep_links_show_the_right_cards_and_finish_in_both_views(self):
        p = self.p
        for pack, red in [("floe",5),("dunes",4),("rail",4),("market",4),("tower",3),("eclipse",6),("barrage",4),("rift",5),
                          ("convoy",5),("battery",4),("airlift",5),("blockade",4)]:
            with self.subTest(pack=pack):
                p.goto(f"http://localhost/?pack={pack}#sandbox-text")
                self.assertEqual(p.input_value("#sbScene"),pack)
                self.assertEqual(p.locator("#sbRows tr").count(),9)
                p.click('#sbFilter [data-deploy-group="new"]')
                self.assertEqual(p.locator("#sbPalette [data-piece]").count(),36)
                p.select_option("#sbPack",pack)
                self.assertEqual(p.locator("#sbPalette [data-piece]").count(),9)
                self.assertEqual(p.locator("#sandboxDialog .portrait-art").count(),0)
                self.assertFalse(p.evaluate("performance.getEntriesByType('resource').some(r=>r.name.includes('.webp'))"))
                p.click("#sbViewGraph")
                self.assertEqual(p.locator("#sbGrid .portrait-art.reserve").count(),9)
                self.assertEqual(p.input_value("#sbPack"),pack)
                self.assertTrue(p.eval_on_selector_all("#sbGrid .portrait-art",
                    "(nodes,file)=>nodes.every(n=>getComputedStyle(n).backgroundImage.includes(file))",pack+".webp"))
                p.click("#sbStep")
                p.click("#sbViewText")
                p.click("#sbFinish")
                self.assertIn("获胜",self.text("#sbResult"))
                p.click("#sbClose")
                p.wait_for_selector("#scenario")
                self.assertEqual(p.input_value("#scenario"),pack)
                self.assertEqual(p.locator("#redCards .unit-card").count(),red)

    def test_pack_links_open_the_same_roster_in_all_views_and_ignore_unknown_names(self):
        p=self.p
        p.goto("http://localhost/?pack=masque#sandbox-text")
        self.assertEqual(p.input_value("#sbScene"),"masque")
        self.assertEqual(p.locator("#sbRows tr").count(),9)
        self.assertIn("无面司仪", self.text("#sbRows"))
        p.click("#sbStep")
        p.click("#sbViewGraph")
        self.assertEqual(self.text("#sbStepCount"),"1")
        self.assertEqual(p.url,"http://localhost/?pack=masque#sandbox")
        p.click("#sbClose")
        p.wait_for_selector("main")
        self.assertEqual(p.input_value("#scenario"),"masque")
        self.assertIn("无面司仪", self.text("#blueCards"))
        p.goto("http://localhost/?pack=unknown#sandbox")
        self.assertEqual(p.input_value("#sbScene"),"quay")
        p.goto("http://localhost/?pack=constructor")
        self.assertEqual(p.input_value("#scenario"),"harbor")

    def test_unit_editor_reveals_the_last_portrait_on_a_phone(self):
        p=self.p
        p.set_viewport_size({"width":360,"height":736})
        p.select_option("#scenario","eclipse")
        p.click('[aria-label="编辑 丧钟石龙"]')
        chosen=p.locator('#palette [aria-pressed="true"]')
        self.assertTrue(chosen.evaluate("""b=>{
          const box=b.parentNode.getBoundingClientRect(), art=b.getBoundingClientRect();
          return art.top>=box.top && art.bottom<=box.bottom;
        }"""))

    def test_swapping_a_portrait_does_not_change_equipment_or_sandbox_mobility(self):
        p=self.p
        p.set_viewport_size({"width":360,"height":736})
        p.select_option("#scenario","shoal")
        p.click('[aria-label="编辑 灯脊鳗"]')
        p.click('[data-emoji="SVG:SWAT"]')
        p.fill("#ufName","新头像")
        p.click("#ufSubmitBtn")
        p.click("#btnSandbox")
        p.click("#sbAdopt")
        unit=next(u for u in self.archive()["units"] if u["name"]=="新头像")
        self.assertEqual((unit["icon"],unit["weapon"]["name"],unit["range"],unit["stride"]),
                         ("SVG:SWAT","弧光放电",4,4))

    def test_direct_text_entry_defers_arena_and_all_art_until_needed(self):
        self.context.set_offline(True)
        p = self.p = self.context.new_page()
        base = "http://localhost/coc7e-arena/"
        serve_local(p,INDEX,self.errors,base)
        art = set()
        p.on("request",lambda r: art.add(r.url) if r.resource_type == "image" else None)
        p.goto(base+"#sandbox-text")
        self.assertTrue(p.is_visible("#sbText"))
        self.assertEqual(p.locator("main, .mast, canvas, dialog:not(#sandboxDialog)").count(),0)
        self.assertFalse(b"data:image/webp" in INDEX.read_bytes())
        self.assertFalse(art)
        p.select_option("#sbScene","canopy")
        self.assertEqual(p.locator("#sbRows tr").count(),9)
        p.click("#sbStep")
        p.click("#sbFinish")
        p.click("#sbReset")
        self.assertFalse(art)
        p.click("#sbViewGraph")
        p.wait_for_load_state("networkidle")
        self.assertIn(base+"assets/board.webp",art)
        self.assertIn(base+"assets/canopy.webp",art)
        self.assertNotIn(base+"assets/masque.webp",art)
        self.assertIn("assets/board.webp",p.evaluate("getComputedStyle(sbGrid).backgroundImage"))
        self.assertEqual(p.locator("main, canvas, dialog:not(#sandboxDialog)").count(),0)
        # Reuse the default roster without loading the arena or its art.
        p.click("#sbAdopt")
        self.assertEqual(len(self.archive()["units"]),6)
        self.assertEqual(p.locator("main, canvas").count(),0)
        p.click("#sbClose")
        p.wait_for_selector("main .unit-card")
        self.assertEqual(p.locator(".unit-card").count(),6)
        self.assertEqual(p.locator("#vfxCanvas").count(),1)
        p.wait_for_load_state("networkidle")
        self.assertIn(base+"assets/scenes.webp",art)
        original=art.copy()
        for _ in range(2):
            p.click("#btnSandbox")
            p.click("#sbViewText")
            p.click("#sbViewGraph")
            p.click("#sbClose")
            p.wait_for_selector("#btnStart")
        self.assertEqual(art,original)
        self.assertEqual(p.locator("main").count(),1)
        p.click("#btnStep")
        self.assertEqual(self.text("#reviewIndex"),"1 / 1")

    def test_sandbox_ime_safe_order_and_space_toggle(self):
        p=self.p
        p.goto("http://localhost/#sandbox-text")
        p.wait_for_selector("#sbText")
        p.click("#sbPrepare")
        p.fill("#sbOrderCell","H5")
        p.eval_on_selector("#sbOrderCell",
            "el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true}))")
        self.assertEqual(self.text("#sbOrderCount"),"指令 0")
        p.press("#sbOrderCell","Enter")
        self.assertEqual(self.text("#sbOrderCount"),"指令 1")
        p.locator("#sbTitle").focus()
        p.keyboard.press("Space")
        self.assertIn("暂停", self.text("#sbRun"))
        p.keyboard.press("Space")
        self.assertIn("继续", self.text("#sbRun"))

if __name__ == "__main__":
    unittest.main(verbosity=2)
