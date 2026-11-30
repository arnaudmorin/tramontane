FROM golang:1.24-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go test ./... && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /tramontane .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /tramontane /tramontane
EXPOSE 8080
USER nonroot
HEALTHCHECK --interval=30s --timeout=3s CMD ["/tramontane", "healthcheck"]
ENTRYPOINT ["/tramontane"]
