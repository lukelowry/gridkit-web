FROM golang:1.26.11-alpine AS build
WORKDIR /build
COPY go.mod ./
COPY packages/solver/server packages/solver/server
COPY apps/solver/andes/*.go apps/solver/andes/
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /usr/local/bin/solver ./apps/solver/andes

FROM python:3.14-slim
ARG ANDES_VERSION=2.0.0
ENV HOME=/opt/andes PYTHONDONTWRITEBYTECODE=1 OPENBLAS_NUM_THREADS=1 MPLCONFIGDIR=/tmp/matplotlib
RUN mkdir -p "$HOME" && pip install --no-cache-dir "andes==${ANDES_VERSION}" && \
    python -c "import andes; andes.prepare(quick=True, nomp=True)"
COPY packages/solver/python/*.py /opt/solver/
ENV PYTHONPATH=/opt/solver
COPY apps/solver/andes/*.py /opt/andes/
COPY apps/solver/andes/translation/*.py /opt/andes/translation/
COPY --from=build /usr/local/bin/solver /usr/local/bin/solver
RUN useradd --uid 10001 --create-home --user-group app && install -d -o app -g app /data
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=15s --retries=5 CMD ["/usr/local/bin/solver", "health"]
ENTRYPOINT ["/usr/local/bin/solver"]
