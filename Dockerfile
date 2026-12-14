FROM node:24-bookworm-slim
WORKDIR /srv/keydesk
COPY db.sql server.mjs ./
COPY lib/ ./lib/
COPY scripts/snapshot.mjs scripts/restore.mjs scripts/recover-owner.mjs ./scripts/
COPY web/ ./web/
RUN mkdir -m 700 data && chown node:node data
USER node
ENV HOST=0.0.0.0 PORT=8787
VOLUME ["/srv/keydesk/data"]
EXPOSE 8787
CMD ["node","server.mjs"]
