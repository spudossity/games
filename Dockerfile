FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG GAMES_VERSION=0.0.0-dev
ENV GAMES_VERSION=${GAMES_VERSION}
RUN npm run build
RUN node scripts/nginx-redirects.mjs

FROM nginxinc/nginx-unprivileged:stable-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03
COPY nginx/nginx.conf /etc/nginx/nginx.conf
COPY nginx/headers.conf /etc/nginx/games/headers.conf
COPY --from=build /src/nginx/redirects.conf /etc/nginx/games/redirects.conf
COPY --from=build /src/dist /usr/share/nginx/html/games
USER 101
EXPOSE 8080
