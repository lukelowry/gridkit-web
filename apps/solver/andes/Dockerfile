ARG ANDES_VERSION=2.0.0
FROM golang:1.26.11-alpine AS build
ARG ANDES_VERSION
WORKDIR /build
COPY go.mod ./
COPY packages/solver/server packages/solver/server
COPY apps/solver/andes/*.go apps/solver/andes/
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w -X main.version=${ANDES_VERSION}" -o /usr/local/bin/solver ./apps/solver/andes

FROM python:3.14-slim
ARG ANDES_VERSION
ENV HOME=/opt/andes PYTHONDONTWRITEBYTECODE=1 OPENBLAS_NUM_THREADS=1 MPLCONFIGDIR=/tmp/matplotlib
RUN mkdir -p "$HOME" && pip install --no-cache-dir "andes==${ANDES_VERSION}" && \
    python -c "import andes; andes.prepare(quick=True, nomp=True)"
RUN python - <<'PY'
import andes
system = andes.System(no_output=True)
for name, fields in {
    "Bus": "idx Vn",
    "Slack": "bus Vn Sn v0 a0",
    "Line": "bus1 bus2 Sn fn Vn1 Vn2 r x g b g1 b1",
    "Shunt": "bus Sn Vn g b",
    "Fault": "bus tf tc rf xf",
}.items():
    missing = set(fields.split()).difference(system.models[name].params)
    if missing:
        raise RuntimeError(f"{name} is missing parameters {missing}")
PY
COPY apps/solver/andes/run.py /opt/andes/run.py
COPY --from=build /usr/local/bin/solver /usr/local/bin/solver
RUN useradd --uid 10001 --create-home --user-group app && install -d -o app -g app /data
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=2s --retries=5 CMD ["/usr/local/bin/solver", "health"]
ENTRYPOINT ["/usr/local/bin/solver"]
