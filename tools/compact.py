"""Build a smaller offline copy of index.html. Only packaging needs the Terser CLI."""
import argparse
import re
import shutil
import subprocess
from pathlib import Path


SOURCE = Path(__file__).resolve().parents[1] / "index.html"
# The HTML and WebP style templates are data. Only the classic, executable scripts go to Terser.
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
    parser.add_argument("output", type=Path, help="Path to the smaller .html file")
    args = parser.parse_args()
    if args.output.resolve() == SOURCE or (args.output.exists() and args.output.samefile(SOURCE)):
        parser.error("Choose a separate output file to keep index.html editable")
    terser = shutil.which("terser")
    if not terser:
        parser.error("Install Terser or run with npm exec --package=terser@5.44.1 -- python tools/compact.py OUTPUT.html")
    html = compact(SOURCE.read_text(encoding="utf-8"), terser)
    size = args.output.write_bytes(html.encode("utf-8"))
    original = SOURCE.stat().st_size
    print(f"{args.output}  {size:,} bytes  ({100*(original-size)/original:.1f}% smaller)")


if __name__ == "__main__":
    main()
