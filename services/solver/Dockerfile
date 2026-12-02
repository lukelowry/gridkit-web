FROM golang:1.26.11-alpine AS build
WORKDIR /solver
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /usr/local/bin/solver .

# GridKit's image. Bump with apps/static/package-site.ts.
FROM ghcr.io/birchfieldresearchgroup/gridkit:develop-perf-20261202T000411290838Z-9ca89d8@sha256:049b866504428e9cd67241c1da37fd5afcdc054eb679e7734ec86b0eda39b37f
COPY --from=build /usr/local/bin/solver /usr/local/bin/solver
RUN useradd --uid 10001 --create-home --user-group app && install -d -o app -g app /data
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=2s --retries=5 CMD ["solver", "health"]
CMD ["solver"]
