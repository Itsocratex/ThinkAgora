FROM n8nio/n8n:2.41.3
COPY --chown=node:node smoke.workflow.json /fixtures/smoke.workflow.json
ENTRYPOINT ["tini", "--", "/bin/sh", "-ec"]
CMD ["n8n import:workflow --input=/fixtures/smoke.workflow.json && n8n publish:workflow --id=ThinkAgoraSmoke1 && exec n8n start"]
