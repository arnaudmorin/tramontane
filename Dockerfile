FROM golang:1.24-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go test ./... && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /mistral-ui .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /mistral-ui /mistral-ui
EXPOSE 8080
USER nonroot
HEALTHCHECK --interval=30s --timeout=3s CMD ["/mistral-ui", "healthcheck"]
ENTRYPOINT ["/mistral-ui"]
