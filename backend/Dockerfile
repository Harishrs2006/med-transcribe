FROM node:24-slim

ENV NODE_ENV=production
WORKDIR /srv

COPY backend/package*.json ./
RUN npm ci --omit=dev

COPY backend/src ./src
# The note feature reads the same medical term list as the speech service.
COPY asr-service/data/medical_terms.txt /srv/medical_terms.txt

ENV TERMS_FILE=/srv/medical_terms.txt \
    DATA_DIR=/data
RUN mkdir -p /data && chown -R node:node /data
USER node

EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:5000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
