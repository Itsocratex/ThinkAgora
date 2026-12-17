FROM n8nio/n8n:2.41.3@sha256:fdce8f852ac7abbb2f31a53170bc3c2eeec45c37c0692a99f2d6c11b3822cd98
COPY --chown=node:node smoke.workflow.json /fixtures/smoke.workflow.json
ENTRYPOINT ["tini", "--", "/bin/sh", "-ec"]
CMD ["n8n import:workflow --input=/fixtures/smoke.workflow.json && n8n publish:workflow --id=ThinkAgoraSmoke1 && exec n8n start"]
