"""Build a smaller static site with its sibling assets. Only packaging needs Terser."""
import argparse
import re
import shutil
import subprocess
from pathlib import Path


SOURCE = Path(__file__).resolve().parents[1] / "index.html"
ASSETS = SOURCE.parent / "assets"
# Leave inert HTML templates intact. The card pack and artwork are separate static files.
SCRIPT = re.compile(r'^(  <script(?: id="[\w-]+")?>)\n(.*?)^  </script>', re.S | re.M)


def compact(html, terser):
    def minify(match):
        result = subprocess.run(
            [terser, "--compress", "--mangle", "--ecma", "2022"],
            input=match[2], stdout=subprocess.PIPE, encoding="utf-8", check=True,
        )
        js = result.stdout.strip()
        if not js or "</script" in js.lower():
            raise ValueError(f"Invalid minifier output for {match[1].strip()}")
        return match[1] + js + "</script>"

    result, count = SCRIPT.subn(minify, html)
    if not count or count != html.count("<script>") + html.count("<script id="):
        raise ValueError("Check the executable script tags in index.html")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="Output HTML path (assets/ is copied alongside)")
    args = parser.parse_args()
    if args.output.resolve() == SOURCE or (args.output.exists() and args.output.samefile(SOURCE)):
        parser.error("Choose a separate output file to keep index.html editable")
    if ASSETS in args.output.resolve().parents:
        parser.error("Choose a path outside the source assets directory")
    terser = shutil.which("terser")
    if not terser:
        parser.error("Install Terser or run with npm exec --package=terser@5.44.1 -- python tools/compact.py OUTPUT.html")
    html = compact(SOURCE.read_text(encoding="utf-8"), terser)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    target = args.output.parent / "assets"
    if target.resolve() != ASSETS:
        shutil.copytree(ASSETS, target, dirs_exist_ok=True)
    size = args.output.write_bytes(html.encode("utf-8"))
    original = SOURCE.stat().st_size
    print(f"{args.output}  {size:,} bytes  ({100*(original-size)/original:.1f}% smaller HTML) + {target}/")


if __name__ == "__main__":
    main()
