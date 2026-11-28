FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg poppler-utils fonts-noto-core \
    tesseract-ocr tesseract-ocr-eng tesseract-ocr-hin tesseract-ocr-ben tesseract-ocr-guj \
    tesseract-ocr-kan tesseract-ocr-mal tesseract-ocr-mar tesseract-ocr-ori tesseract-ocr-pan tesseract-ocr-tam tesseract-ocr-tel \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && mkdir -p /app/data && chown node:node /app/data
COPY --chown=node:node server ./server
COPY --chown=node:node scripts/whatsapp-setup.js ./scripts/whatsapp-setup.js
COPY --chown=node:node scripts/refresh-webhook.js scripts/finish-whatsapp-setup.js ./scripts/
COPY --chown=node:node scripts/ai-setup.js scripts/setup-selfhost.js ./scripts/
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/app/data
USER node
EXPOSE 3000
CMD ["node", "server/index.js"]
