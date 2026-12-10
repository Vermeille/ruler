FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY deploy/executive-office/ release/
COPY scripts/localize-executive-office.mjs ./
RUN node localize-executive-office.mjs /app/release /app/site

FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=build /app/site/ ./site/
COPY deploy/executive-office/server/ ./server/
EXPOSE 80
CMD ["node", "server/main.mjs"]
