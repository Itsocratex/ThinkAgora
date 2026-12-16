FROM node:24-alpine3.23@sha256:5628fc5dfc8988bba1d56977ef27a39c4d42e3f33f6cf59c207e19e1379c8b35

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
