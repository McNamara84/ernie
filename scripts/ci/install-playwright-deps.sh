#!/usr/bin/env bash
# Install the system packages of one Playwright browser on a GitHub-hosted Ubuntu runner.
# Usage: install-playwright-deps.sh <browser> <package directory>
set -euo pipefail

browser=${1:?Browser required}
packages=${2:?Package directory required}
apt_config=/etc/apt/apt.conf.d/99playwright
mirrors=/etc/apt/apt-mirrors.txt

# apt reuses packages in this directory if their version and size match the current package index.
configure_apt() {
    printf '%s\n' "Dir::Cache::archives \"$packages\";" 'APT::Keep-Downloaded-Packages "true";' "$@" | sudo tee "$apt_config" > /dev/null
}

# Root also runs the time limit, because the runner user cannot stop apt.
# Stopping a download is safe. Stopping dpkg would leave packages half installed.
download() {
    sudo env "PATH=$PATH" timeout --kill-after=10 "$1" node node_modules/playwright/cli.js install-deps "$browser"
}

mkdir -p "$packages"
configure_apt 'APT::Get::Download-Only "true";'

# A normal download takes a few seconds. The last attempt may be slow, because a late result is better than none.
downloaded=false
for limit in 120 120 1200; do
    if download "$limit"; then
        downloaded=true
        break
    fi
    echo "::warning::Downloading the system packages for $browser failed or took longer than $limit seconds."
    # The runner lists its mirrors by priority. Try the next one; apt continues partial downloads.
    if [[ -f "$mirrors" && $(grep -c . "$mirrors") -gt 1 ]]; then
        sudo sed -i 1d "$mirrors"
    fi
    sleep 10
done
[[ "$downloaded" == true ]] || exit 1

configure_apt
npx playwright install-deps "$browser"

# Remove outdated versions, so that the cached directory does not grow with every runner image.
sudo apt-get autoclean > /dev/null
