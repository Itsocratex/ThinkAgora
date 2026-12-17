FROM node:24-alpine3.23@sha256:5628fc5dfc8988bba1d56977ef27a39c4d42e3f33f6cf59c207e19e1379c8b35 AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG APP_VERSION=local
ENV NEXT_PUBLIC_API_URL=/api NEXT_PUBLIC_USE_MOCKS=false BUILD_CONTAINER=true NEXT_TELEMETRY_DISABLED=1
RUN printf '{"version":"%s"}' "$APP_VERSION" > public/version.json && npm run build

FROM node:24-alpine3.23@sha256:5628fc5dfc8988bba1d56977ef27a39c4d42e3f33f6cf59c207e19e1379c8b35
WORKDIR /app
ENV NODE_ENV=production PORT=8080 NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 8080
# ECS puede sustituir HOSTNAME. El túnel necesita acceder por 127.0.0.1.
CMD ["sh", "-c", "HOSTNAME=0.0.0.0 exec node server.js"]
