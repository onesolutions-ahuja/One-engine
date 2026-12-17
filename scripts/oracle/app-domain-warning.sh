# Sourced by deploy-frontend.sh: run the tenant app-domain vhost step and
# make its outcome impossible to miss on a successful deploy.
#
# Tenant domains must never block the main deploy (2026-12-17: a rival
# default_server vhost rolled back a full deploy), but a pending or failed
# app-domain step must not be silent either: stderr alone never reaches the
# deploy trail the Deploy screen reads (the OCI runner only keeps stderr on
# failure), so the warning is also written to that trail and repeated in the
# frontend deploy's success line.
#
# ensure-app-domain-vhost.sh exit codes: 0 verified, 3 rival-default only
# (tenant domains pending, non-fatal), anything else a real failure.
# This step always returns 0; APP_DOMAIN_WARNING carries the outcome.

APP_DOMAIN_WARNING=""

run_app_domain_vhost_step() {
  local ensure_script="$1" output rc
  APP_DOMAIN_WARNING=""
  output="$(mktemp)"
  if bash "$ensure_script" >"$output" 2>&1; then rc=0; else rc=$?; fi
  cat "$output"
  rm -f "$output"
  case "$rc" in
    0) ;;
    3)
      APP_DOMAIN_WARNING="WARNING: tenant domains pending (another default_server vhost intercepts unknown Hosts); main site deployed, tenant domains are not live yet"
      echo "$APP_DOMAIN_WARNING"
      ;;
    *)
      APP_DOMAIN_WARNING="WARNING: app-domain vhost step FAILED (exit $rc); main site deployed, tenant domains are not live — see the deploy log"
      # Loudly: both streams, plus the trail and success line below.
      echo "$APP_DOMAIN_WARNING" >&2
      echo "$APP_DOMAIN_WARNING"
      ;;
  esac
  return 0
}

# On deploy success only: write the warning where the deploy trail reads it,
# in the same fixed format deploy-full-stack.sh uses for its milestones
# (never arbitrary shell output). METADRIVE_DEPLOY_TRAIL_FILE is a test
# override; production always uses the root-owned trail file.
report_app_domain_warning_to_trail() {
  [[ -n "${APP_DOMAIN_WARNING:-}" ]] || return 0
  [[ "${METADRIVE_OCI_DEPLOY_MONITOR:-}" == 1 ]] || return 0
  local trail="${METADRIVE_DEPLOY_TRAIL_FILE:-/var/lib/metadrive/oci-deployment/trail}"
  [[ -f "$trail" ]] || return 0
  if [[ -z "${METADRIVE_DEPLOY_TRAIL_FILE:-}" && "$(stat -c %u "$trail")" != 0 ]]; then
    return 0
  fi
  printf '%s deploying — %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    "$APP_DOMAIN_WARNING" >> "$trail"
}
