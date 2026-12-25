FROM node:22-bookworm-slim

# Install Xvfb + Chromium dependencies
RUN apt-get update && apt-get install -y \
    xvfb \
    libnss3 \
    libatk1.0-0 \
    libatk-bridge2.0-0 \
    libcups2 \
    libdrm2 \
    libxkbcommon0 \
    libxcomposite1 \
    libxdamage1 \
    libxfixes3 \
    libxrandr2 \
    libgbm1 \
    libasound2 \
    libpango-1.0-0 \
    libcairo2 \
    libxshmfence1 \
    fonts-liberation \
    fonts-noto-color-emoji \
    wget \
    ca-certificates \
    --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install dependencies
COPY package*.json ./
RUN npm ci

# Install Chromium untuk patchright
RUN npx patchright install chromium --with-deps

# Copy source
COPY . .

# Expose port
EXPOSE 3000

# Start Xvfb lalu node
CMD Xvfb :99 -screen 0 1280x720x24 -ac & \
    sleep 1 && \
    DISPLAY=:99 node src/server.js
