FROM ubuntu:26.04@sha256:d66b366dac61b575bee2aef07e9c26e8070096fbe84a3d4d3eb0da069b5d76db AS ubuntu

ARG SYSTEM_PACKAGES_REFRESH
RUN echo "System package refresh: ${SYSTEM_PACKAGES_REFRESH}" \
    && apt-get update && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y \
    && rm -rf /var/lib/apt/lists/*

# F-UJI 4.0.1 requires CPython 3.13. Ubuntu 26.04 ships 3.14.
FROM ubuntu AS python-build
ARG PYTHON_VERSION=3.13.18
ARG PYTHON_SHA256=abb0102e6d4ae027509bcb82327d9dd85515b44a3ba8ad538cfc5e9847029f68
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        build-essential ca-certificates curl libbz2-dev libexpat1-dev libffi-dev libgdbm-compat-dev libgdbm-dev \
        liblzma-dev libncurses-dev libreadline-dev libsqlite3-dev libssl-dev uuid-dev xz-utils zlib1g-dev \
    && curl -fsSL --retry 5 "https://www.python.org/ftp/python/${PYTHON_VERSION}/Python-${PYTHON_VERSION}.tar.xz" -o /tmp/python.tar.xz \
    && echo "${PYTHON_SHA256}  /tmp/python.tar.xz" | sha256sum -c - \
    && mkdir /tmp/python && tar -xJf /tmp/python.tar.xz -C /tmp/python --strip-components=1 \
    && cd /tmp/python && ./configure --enable-shared --with-system-expat --with-ensurepip=no \
    && make -j"$(nproc)" && make install \
    && rm -rf /usr/local/lib/python3.13/ensurepip /usr/local/lib/python3.13/test \
    && ldconfig && python3 --version

FROM fuji-input AS wheel-scripts
RUN mkdir /wheel-bin && python3 - <<'PY'
from importlib.metadata import entry_points
from pathlib import Path
from shutil import copy2

for entry in entry_points(group="console_scripts"):
    script = Path("/usr/local/bin") / entry.name
    if script.is_file():
        copy2(script, "/wheel-bin")
PY

FROM ubuntu
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        ca-certificates libatomic1 libbz2-1.0 libexpat1 libffi8 libgdbm-compat4t64 libgdbm6t64 liblzma5 \
        libncursesw6 libreadline8t64 libsqlite3-0 libssl3t64 libtinfo6 libuuid1 netbase openjdk-21-jre-headless \
        tzdata zlib1g \
    && rm -rf /var/lib/apt/lists/*
COPY --from=python-build /usr/local /usr/local
# These are the pinned upstream application and its installed Python distributions,
# including wheel metadata. Chromium is installed for the candidate OS below.
COPY --from=fuji-input /usr/src/app /usr/src/app
COPY --from=fuji-input /usr/local/lib/python3.13/site-packages /usr/local/lib/python3.13/site-packages
COPY --from=fuji-input /usr/local/share/fonts/xfonts-scalable /usr/local/share/fonts/xfonts-scalable
COPY --from=fuji-input /usr/local/share/doc/xfonts-scalable /usr/local/share/doc/xfonts-scalable
COPY docker/fuji/start.py /usr/local/bin/start-fuji.py
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/usr/src/app
WORKDIR /usr/src/app
RUN ldconfig && python3 -m playwright install --with-deps chromium \
    && apt-get purge -y xvfb xserver-common xfonts-scalable xfonts-utils libfontenc1 \
    && fc-cache /usr/local/share/fonts/xfonts-scalable \
    && apt-get clean && rm -rf /var/lib/apt/lists/*
COPY --from=wheel-scripts /wheel-bin/ /usr/local/bin/
RUN playwright --version && uvicorn --version
EXPOSE 1071
ENTRYPOINT ["python3"]
CMD ["/usr/local/bin/start-fuji.py"]
