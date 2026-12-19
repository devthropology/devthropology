#!/bin/sh
# Production installs omit dev dependencies. CI and deploys don't need hooks.
if [ -n "$CI$RAILWAY_ENVIRONMENT$RAILWAY_PROJECT_ID$CF_PAGES" ] || [ ! -x node_modules/.bin/prek ]; then
  exit 0
fi

# A custom Git hooks path shouldn't prevent dependency installation.
pnpm run setup || echo 'Could not install hooks. Retry with pnpm run setup.' >&2
