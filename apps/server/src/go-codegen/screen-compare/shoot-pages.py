"""Pictures of whole pages at every screen size: shoot-pages.py <site dir> <out dir> <prefix> <cases.json>"""
import functools, http.server, json, sys, threading
from playwright.sync_api import sync_playwright

site, out, prefix, plan = sys.argv[1], sys.argv[2], sys.argv[3], json.load(open(sys.argv[4]))


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=site))
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome",
        # A desktop browser shows scrollbars; they take room from what scrolls.
        ignore_default_args=["--hide-scrollbars"], args=["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader",
        "--disable-lcd-text", "--hide-scrollbars"])
    for number, name in enumerate(plan["names"]):
        first = plan["screens"][0]
        page = browser.new_page(viewport={"width": first[0], "height": first[1]})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)[:300]))
        page.on("console", lambda m: errors.append(m.text[:300]) if m.type == "error" else None)
        address = f"http://127.0.0.1:{server.server_port}/?p={number}"
        page.goto(address)
        if prefix == "go":
            page.wait_for_selector("flutter-view, flt-glass-pane", state="attached", timeout=90000)
            page.wait_for_timeout(8000)
        for width, height in plan["screens"]:
            page.set_viewport_size({"width": width, "height": height})
            if prefix != "go":
                page.goto(address)
            page.wait_for_timeout(1500)
            page.screenshot(path=f"{out}/{prefix}-{name}-{width}.png")
        for e in errors[:4]:
            print(prefix, name, e)
        page.close()
    browser.close()
