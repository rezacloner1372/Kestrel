FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -o /crm ./cmd/kestrel

FROM alpine:3.22
RUN apk add --no-cache ca-certificates && addgroup -S crm && adduser -S -G crm crm
COPY --from=build /crm /usr/local/bin/crm
USER crm
EXPOSE 8080
ENTRYPOINT ["crm","serve"]
