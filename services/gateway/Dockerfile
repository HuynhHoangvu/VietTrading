FROM golang:1.23 AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /gateway .

FROM gcr.io/distroless/static:nonroot
COPY --from=build /gateway /gateway
# Production chỉ có OKX và Yahoo (giá thật). Kịch bản, neo ECB và basis vàng KHÔNG đóng vào ảnh: không bật được nhầm nguồn giả.
COPY yahoo_symbols.json /yahoo_symbols.json
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/gateway"]
