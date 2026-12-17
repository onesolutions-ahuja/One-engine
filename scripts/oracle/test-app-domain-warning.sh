#!/usr/bin/env bash
# Fixture test for app-domain-warning.sh (sourced by deploy-frontend.sh):
# a pending (exit 3) or failed (exit 1) tenant-domain step must surface on
# deploy success — in APP_DOMAIN_WARNING for the success line and on the
# deploy trail — while never failing the main deploy itself.
set -euo pipefail
HELPER=$(realpath "$(dirname "$0")/app-domain-warning.sh")
TEMP=$(mktemp -d)
trap 'rm -rf "$TEMP"' EXIT
# shellcheck source=app-domain-warning.sh
source "$HELPER"

fake_ensure() { # name exit_code
  printf '#!/usr/bin/env bash\necho "ensure says %s"\nexit %s\n' "$1" "$2" > "$TEMP/$1.sh"
  echo "$TEMP/$1.sh"
}

# 1. Verified (exit 0): no warning, nothing on the trail.
trail="$TEMP/trail"; : > "$trail"
export METADRIVE_OCI_DEPLOY_MONITOR=1 METADRIVE_DEPLOY_TRAIL_FILE="$trail"
run_app_domain_vhost_step "$(fake_ensure verified 0)" > "$TEMP/out" 2>&1
test -z "$APP_DOMAIN_WARNING"
report_app_domain_warning_to_trail
test ! -s "$trail"
grep -q "ensure says verified" "$TEMP/out"

# 2. Rival-default pending (exit 3): step still succeeds (main deploy
#    continues), warning is set, printed, and written to the trail.
run_app_domain_vhost_step "$(fake_ensure pending 3)" > "$TEMP/out" 2>&1
case "$APP_DOMAIN_WARNING" in *"tenant domains pending"*) ;; *)
  echo "FAIL: pending warning not recorded: $APP_DOMAIN_WARNING" >&2; exit 1;; esac
grep -q "tenant domains pending" "$TEMP/out"
report_app_domain_warning_to_trail
grep -q "deploying — WARNING: tenant domains pending" "$trail"

# 3. Real failure (exit 1): step still succeeds, but warns loudly as FAILED
#    on stdout AND stderr, and on the trail.
run_app_domain_vhost_step "$(fake_ensure failed 1)" > "$TEMP/out" 2> "$TEMP/err"
case "$APP_DOMAIN_WARNING" in *"FAILED (exit 1)"*) ;; *)
  echo "FAIL: failure warning not recorded: $APP_DOMAIN_WARNING" >&2; exit 1;; esac
grep -q "FAILED" "$TEMP/out"
grep -q "FAILED" "$TEMP/err"
report_app_domain_warning_to_trail
grep -q "deploying — WARNING: app-domain vhost step FAILED" "$trail"

# 4. Without the OCI monitor the trail is untouched (GitHub/manual deploys
#    still get the warning in the success line via APP_DOMAIN_WARNING).
: > "$trail"
unset METADRIVE_OCI_DEPLOY_MONITOR
run_app_domain_vhost_step "$(fake_ensure pending2 3)" > /dev/null 2>&1
test -n "$APP_DOMAIN_WARNING"
report_app_domain_warning_to_trail
test ! -s "$trail"

# 5. deploy-frontend.sh actually wires the helper into its success line.
FRONTEND=$(realpath "$(dirname "$0")/deploy-frontend.sh")
grep -q 'run_app_domain_vhost_step' "$FRONTEND"
grep -q 'report_app_domain_warning_to_trail' "$FRONTEND"
grep -q 'Oracle frontend deployed: $SHA${APP_DOMAIN_WARNING:+' "$FRONTEND"

echo "PASS: pending/failed app-domain steps warn on trail + success line, never block deploy"
