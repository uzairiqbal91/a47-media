# Stitch worker — Node + ffmpeg. Railway builds this Dockerfile and runs `npm start` (tsx at runtime).
FROM node:20-slim

# ffmpeg + ffprobe (the whole point — Vercel has none).
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install runtime deps first (cache layer). tsx is a runtime dep, so keep it under --omit=dev.
# `npm ci` against the committed lockfile — reproducible installs, no drift between deploys.
COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

ENV NODE_ENV=production
# Railway injects PORT; default 8080 for local docker runs.
ENV PORT=8080
EXPOSE 8080

CMD ["npm", "start"]
