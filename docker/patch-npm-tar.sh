#!/bin/sh
set -eu

# npm 12.2.3 bundles tar 7.5.22. Apply the compatible fix for CVE-2026-140242
# until npm ships it. Replacing tar with v8 breaks npm ci.
cd /usr/local/lib/node_modules/npm/node_modules
if [ "$(node -p "require('./tar/package.json').version")" != '7.5.22' ]; then
    exit 0
fi

curl -fsSL --retry 3 https://registry.npmjs.org/tar/-/tar-7.5.24.tgz -o /tmp/npm-tar.tgz
echo 'b68fcec6e0a4e4379538d7238ce0d3eda7a846ae4d20f3e57cf734b4d30bfb02e59dfeaee41709cfded4ba4bf7a53de3ce8ae416151ebf296402206bf99995db  /tmp/npm-tar.tgz' | sha512sum -c -
rm -rf ./tar
mkdir ./tar
tar -xzf /tmp/npm-tar.tgz --no-same-owner --strip-components=1 -C ./tar
rm /tmp/npm-tar.tgz
