# syntax=docker/dockerfile:1
FROM golang:1.26.11-alpine AS build
WORKDIR /build
COPY go.mod ./
COPY packages/solver/server packages/solver/server
COPY packages/solver/python/main.go packages/solver/python/
RUN --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /usr/local/bin/solver ./packages/solver/python

FROM python:3.14-slim
ARG SOLVER
ENV HOME=/opt/solver PYTHONDONTWRITEBYTECODE=1 OPENBLAS_NUM_THREADS=1 MPLCONFIGDIR=/tmp/matplotlib
COPY apps/solver/${SOLVER}/requirements.txt /opt/solver/
RUN python -m pip install --no-cache-dir -r /opt/solver/requirements.txt
COPY packages/solver/python/*.py /opt/solver/
COPY apps/solver/${SOLVER}/python/*.py /opt/solver/app/
# Open one session: it checks the engine, and ANDES generates its model code.
RUN python /opt/solver/worker.py /opt/solver/app < /dev/null > /dev/null
COPY --from=build /usr/local/bin/solver /usr/local/bin/solver
RUN useradd --uid 10001 --create-home --user-group app && install -d -o app -g app /data
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=15s --retries=5 CMD ["/usr/local/bin/solver", "health"]
ENTRYPOINT ["/usr/local/bin/solver"]
