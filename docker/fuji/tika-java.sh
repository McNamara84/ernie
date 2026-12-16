#!/bin/sh
# F-UJI calls tika-python 3.1 without a config path. It reads X-TIKA:content.
exec java "$@" --config /opt/tika/tika-config.json
