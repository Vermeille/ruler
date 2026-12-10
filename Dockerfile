FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY deploy/executive-office/ release/
COPY scripts/localize-executive-office.mjs ./
RUN node localize-executive-office.mjs /app/release /app/site

FROM nginx:stable-alpine
COPY --from=build /app/site/ /usr/share/nginx/html/
EXPOSE 80
