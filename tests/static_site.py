"""Serve only a local arena build to Playwright, including its own sibling assets."""
SITE = "http://localhost/"


def site_files(index):
    yield "", index, "text/html; charset=utf-8"
    types = {".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
             ".webp": "image/webp"}
    for path in sorted((index.parent / "assets").glob("*")):
        if path.suffix in types and path.is_file():
            yield "assets/" + path.name, path, types[path.suffix]


def serve_local(target, index, errors, base=SITE):
    routes = {base + key: (path, mime) for key, path, mime in site_files(index)}

    def local(route):
        url = route.request.url.partition("?")[0]
        if url in routes:
            path, mime = routes[url]
            route.fulfill(path=path, content_type=mime)
        else:
            errors.append(url)
            route.abort()

    target.route("**/*", local)
