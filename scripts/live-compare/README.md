# QuidTill vs QuidTill GO, live

Compares the published app and its GO app on the real site: same login, same
taps, then words, pictures, lists and errors side by side.

Setup (once), in GitHub: Settings -> Secrets and variables -> Actions
- Secrets: `QT_TEST_EMAIL`, `QT_TEST_PASSWORD`, `QT_TEST_PIN` (a test login)
- Variables (optional): `QT_TEST_USER` (name on the PIN screen),
  `QT_TEST_TILL_WEB`, `QT_TEST_TILL_GO` (default: first and second till)

Run: Actions -> "QuidTill vs GO (live)" -> Run workflow. It also runs nightly.
Report: the run's Artifacts -> live-compare-report -> index.html.

More taps: add steps to `journeys.json` (`tap:Name`, `type:text`, `wait:ms`).
