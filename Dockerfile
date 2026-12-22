# Two images from one file: --target proxy (Go) and --target ui (admin API and web UI).
FROM golang:1.27.5-alpine AS go-build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
COPY db ./db
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/hyshys ./cmd/hyshys

FROM node:24-alpine AS ui-build
WORKDIR /src/ui
COPY ui/package.json ui/package-lock.json ./
RUN npm ci
COPY ui/web/package.json ui/web/package-lock.json ./web/
RUN npm ci --prefix web
COPY ui ./
RUN npm run build && npm run build --prefix web && npm prune --omit=dev

FROM alpine:3.24 AS proxy
COPY --from=go-build /out/hyshys /usr/local/bin/hyshys
RUN mkdir /data && chown 1000:1000 /data
USER 1000:1000
WORKDIR /data
ENTRYPOINT ["hyshys"]

FROM node:24-alpine AS ui
WORKDIR /app/ui
COPY --from=ui-build /src/ui/package.json ./
COPY ui/package-lock.json ./
COPY ui/web/package-lock.json ./web/package-lock.json
COPY --from=ui-build /src/ui/node_modules ./node_modules
COPY --from=ui-build /src/ui/dist ./dist
COPY --from=ui-build /src/ui/web/dist ./web/dist
COPY README.md CHANGELOG.md LICENSE go.mod /app/
COPY docs /app/docs
COPY db /app/db
RUN mkdir /data && chown 1000:1000 /data
USER 1000:1000
CMD ["node", "dist/server.js"]
