ARG SOLVER_IMAGE=ghcr.io/birchfieldresearchgroup/gridkit:develop
FROM golang:1.26.11-alpine AS build
WORKDIR /solver
ARG SOLVER_ADAPTER=gridkit
COPY go.mod ./
COPY apps/solver apps/solver
COPY adapters/${SOLVER_ADAPTER} adapters/${SOLVER_ADAPTER}
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /usr/local/bin/solver ./adapters/${SOLVER_ADAPTER}/cmd

FROM ${SOLVER_IMAGE}
COPY --from=build /usr/local/bin/solver /usr/local/bin/solver
RUN useradd --uid 10001 --create-home --user-group app && install -d -o app -g app /data
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=2s --retries=5 CMD ["/usr/local/bin/solver", "health"]
ENTRYPOINT ["/usr/local/bin/solver"]
