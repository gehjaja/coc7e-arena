"""Optional end-to-end tests. Install Python Playwright and Chromium, then run this file."""
import json
import shutil
import unittest
from pathlib import Path
from playwright.sync_api import sync_playwright

INDEX = Path(__file__).resolve().parents[1] / "index.html"


class ArenaTests(unittest.TestCase):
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
        self.p = self.browser.new_page(viewport={"width": 1366, "height": 860}, locale="zh-CN")
        self.p.on("pageerror", lambda e: self.errors.append(str(e)))
        # Real origin for storage, served from disk. External requests fail the test.
        def offline(route):
            if route.request.url == "http://localhost/":
                route.fulfill(path=INDEX, content_type="text/html; charset=utf-8")
            else:
                self.errors.append(route.request.url)
                route.abort()
        self.p.route("**/*", offline)
        self.p.set_default_timeout(2500)
        self.p.goto("http://localhost/")

    def tearDown(self):
        self.p.close()
        self.assertEqual(self.errors, [])

    def text(self, selector):
        return self.p.locator(selector).inner_text()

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
        p.click("#btnStart")
        p.wait_for_timeout(80)
        p.click("#btnPause")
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
        for width in (1280,1440,1920):
            p.set_viewport_size({"width":width,"height":850})
            red = p.locator("#redCards").bounding_box()
            blue = p.locator("#blueCards").bounding_box()
            self.assertLess(red["y"] + red["height"],780)
            self.assertAlmostEqual(red["height"],blue["height"],delta=25)
            self.assertEqual(p.locator("#redCards .unit-card").count(),6)
            self.assertTrue(p.locator("#redCards .unit-card").evaluate_all(
                "(cards)=>cards.every(c=>c.clientWidth>=c.scrollWidth - 1)"))
        p.click("#btnStep")
        self.assertTrue(p.is_visible(".unit-card.is-acting"))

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
        p.wait_for_selector("#labResults")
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


if __name__ == "__main__":
    unittest.main(verbosity=2)
