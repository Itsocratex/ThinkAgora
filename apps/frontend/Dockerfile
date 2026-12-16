FROM nginxinc/nginx-unprivileged:stable-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03

ARG APP_VERSION=local
ARG ENABLE_AWS_SMOKE=false
USER root
COPY public/ /usr/share/nginx/html/
COPY aws-smoke.conf /tmp/aws-smoke.conf
RUN printf '{"status":"ok","component":"frontend","version":"%s"}\n' "$APP_VERSION" > /usr/share/nginx/html/health
RUN if [ "$ENABLE_AWS_SMOKE" = true ]; then cp /tmp/aws-smoke.conf /etc/nginx/conf.d/default.conf; fi
USER 101

EXPOSE 8080
