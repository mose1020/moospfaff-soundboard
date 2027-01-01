FROM node:24-alpine

LABEL org.opencontainers.image.title="Moospfaff Soundboard" \
      org.opencontainers.image.source="https://github.com/mose1020/moospfaff-soundboard"

WORKDIR /app
# Die README nennt die Herkunft der Töne und gehört deshalb dazu.
COPY package.json README.md server.js ./
COPY public ./public
COPY sounds ./sounds

# Im Container muss der Server auf allen Adressen lauschen, sonst ist er von außen nicht erreichbar.
ENV HOST=0.0.0.0 PORT=8095
EXPOSE 8095
USER node
CMD ["node", "server.js"]
