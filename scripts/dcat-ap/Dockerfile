FROM python:3.15.3-alpine@sha256:93eab76ffab2e66f6de1d23462282416ab6f0d99938f18d5f2d2ba4fc3845b23
RUN apk upgrade --no-cache && apk add --no-cache bash ca-certificates curl openjdk21-jre-headless
ARG JENA_VERSION=6.4.0
RUN (curl -fsSL --retry 3 "https://downloads.apache.org/jena/binaries/apache-jena-${JENA_VERSION}.tar.gz" -o /tmp/jena.tar.gz \
    || curl -fsSL --retry 3 "https://archive.apache.org/dist/jena/binaries/apache-jena-${JENA_VERSION}.tar.gz" -o /tmp/jena.tar.gz) \
    && echo '3b4a22a755b19dea841ee2b7ab59c62d32bd9a458a2fedbda29911b11cb64ed8c4752627448da738497ad902c0068fb81097bb6cbb8ce7a4509dedc02bfefa90  /tmp/jena.tar.gz' | sha512sum -c - \
    && tar -xzf /tmp/jena.tar.gz -C /opt && rm /tmp/jena.tar.gz
ENV PATH="/opt/apache-jena-${JENA_VERSION}/bin:${PATH}"
COPY requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt && pip check \
    && python -m pip uninstall -y pip && rm -rf /usr/local/lib/python3.15/ensurepip
WORKDIR /workspace
ENTRYPOINT ["python", "scripts/dcat-ap/validate.py"]
