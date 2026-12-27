"""Build a smaller static site with its sibling assets. Only packaging needs Terser."""
import argparse
import re
import shutil
import subprocess
from pathlib import Path


SOURCE = Path(__file__).resolve().parents[1] / "index.html"
ASSETS = SOURCE.parent / "assets"
# Page bootstrap and shared rules. The two view factories live in assets/.
SCRIPT = re.compile(r'^(  <script(?: id="[\w-]+")?>)\n(.*?)^  </script>', re.S | re.M)


def minify_script(terser, source):
    result = subprocess.run(
        [terser, "--compress", "--mangle", "--ecma", "2022"],
        input=source, stdout=subprocess.PIPE, encoding="utf-8", check=True,
    )
    if not result.stdout.strip():
        raise ValueError("Empty minifier output")
    return result.stdout.strip()


def compact(html, terser):
    def minify(match):
        js = minify_script(terser, match[2])
        if "</script" in js.lower():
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
    target = args.output.parent / "assets"
    if ASSETS in args.output.resolve().parents or target.resolve() == ASSETS:
        parser.error("Use a separate output directory to keep the original scripts editable")
    terser = shutil.which("terser")
    if not terser:
        parser.error("Install Terser or run with npm exec --package=terser@5.44.1 -- python tools/compact.py OUTPUT.html")
    html = compact(SOURCE.read_text(encoding="utf-8"), terser)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    target.mkdir(exist_ok=True)
    for path in ASSETS.iterdir():
        dest = target / path.name
        if dest.exists() and dest.samefile(path):
            parser.error(f"Refusing to overwrite {path}")
        if path.suffix == ".js":
            dest.write_text(minify_script(terser, path.read_text(encoding="utf-8")), encoding="utf-8")
        else:
            shutil.copy2(path, dest)
    size = args.output.write_bytes(html.encode("utf-8"))
    original = SOURCE.stat().st_size
    print(f"{args.output}  {size:,} bytes  ({100*(original-size)/original:.1f}% smaller HTML) + {target}/")


if __name__ == "__main__":
    main()
