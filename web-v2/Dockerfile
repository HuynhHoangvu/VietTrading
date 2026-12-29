# Next.js 15 (web-v2). Build context = thư mục web-v2. Cổng 3000 trong container.
# NEXT_PUBLIC_GATEWAY_WS_URL và API_INTERNAL_URL được nướng vào bản build (rewrites đọc lúc build), nên phải truyền bằng --build-arg.
FROM node:22-slim AS build
RUN npm i -g pnpm@10
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
ARG NEXT_PUBLIC_GATEWAY_WS_URL=ws://localhost:8080/stream/ws
ARG API_INTERNAL_URL=http://api:8000
ENV NEXT_PUBLIC_API_MOCK= NEXT_PUBLIC_GATEWAY_WS_URL=$NEXT_PUBLIC_GATEWAY_WS_URL API_INTERNAL_URL=$API_INTERNAL_URL NEXT_TELEMETRY_DISABLED=1
RUN pnpm build && CI=true pnpm prune --prod --ignore-scripts

FROM node:22-slim
# chạy thẳng bằng node: bỏ npm khỏi ảnh chạy để bớt gói có lỗ hổng. next start đọc next.config.ts nên typescript nằm trong dependencies
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-*
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build /app ./
USER node
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "3000"]
