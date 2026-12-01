FROM node:24-alpine3.23

ARG APP_VERSION=local
ARG ENABLE_AWS_SMOKE=false
ENV APP_VERSION=$APP_VERSION
WORKDIR /app
RUN if [ "$ENABLE_AWS_SMOKE" = true ]; then \
      apk add --no-cache aws-cli postgresql17-client && \
      wget -q -O /app/rds-ca.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem; \
    fi
COPY --chown=node:node server.mjs aws-smoke.mjs ./
COPY --chown=node:node public/ ./public/
USER node

EXPOSE 8080
CMD ["node", "server.mjs"]
