"""Pictures of every sheet of one app: shoot.py <site dir> <out dir> <prefix> <pages> <height>"""
import functools, http.server, sys, threading
from playwright.sync_api import sync_playwright

site, out, prefix, pages, height = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5])


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=site))
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome",
        # A desktop browser shows scrollbars; they take room from what scrolls.
        ignore_default_args=["--hide-scrollbars"], args=["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader",
        # Coloured letter edges depend on the computer; letter edges are the one agreed exception.
        "--disable-lcd-text"])
    for page_no in range(pages):
        page = browser.new_page(viewport={"width": 1900, "height": height})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)[:300]))
        page.on("console", lambda m: errors.append(m.text[:300]) if m.type == "error" else None)
        page.goto(f"http://127.0.0.1:{server.server_port}/?p={page_no}")
        if prefix == "go":
            page.wait_for_selector("flutter-view, flt-glass-pane", state="attached", timeout=90000)
            page.wait_for_timeout(9000)
        else:
            page.wait_for_timeout(1500)
        page.screenshot(path=f"{out}/{prefix}-{page_no}.png")
        for e in errors[:4]:
            print(prefix, page_no, e)
        page.close()
    browser.close()
