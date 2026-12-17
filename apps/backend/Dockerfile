FROM node:24-alpine3.23@sha256:5628fc5dfc8988bba1d56977ef27a39c4d42e3f33f6cf59c207e19e1379c8b35 AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json server.d.mts ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine3.23@sha256:5628fc5dfc8988bba1d56977ef27a39c4d42e3f33f6cf59c207e19e1379c8b35

ARG APP_VERSION=local
ARG ENABLE_AWS_SMOKE=false
ENV APP_VERSION=$APP_VERSION
WORKDIR /app
RUN if [ "$ENABLE_AWS_SMOKE" = true ]; then \
      apk add --no-cache aws-cli postgresql17-client && \
      wget -q -O /app/rds-ca.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem; \
    fi
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY aws-smoke.mjs server.mjs ./
RUN mkdir .artifacts && chown node:node .artifacts
ENV NODE_ENV=production PORT=8081
USER node
EXPOSE 8081
CMD ["node", "dist/main.js"]
