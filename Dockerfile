# ویدیوسَیو — تصویر داکر آماده برای Railway / Render / هر هاست داکری
FROM node:20-bookworm-slim

# python3 برای yt-dlp و ffmpeg برای خروجی MP3 (curl برای healthcheck)
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-pip ffmpeg ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*

# نصب yt-dlp — هر بار build، آخرین نسخه نصب می‌شود
RUN pip3 install --no-cache-dir --break-system-packages -U yt-dlp

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000

COPY package.json server.js ./
COPY public ./public

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD curl -sf "http://localhost:${PORT:-3000}/api/health" || exit 1

CMD ["node", "server.js"]
