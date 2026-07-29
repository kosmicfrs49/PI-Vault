# syntax=docker/dockerfile:1

# --- Stage 1: build the frontend (Vite) ---
FROM node:22-slim AS frontend
WORKDIR /frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build   # -> /frontend/dist

# --- Stage 2: build the backend (TypeScript -> JS) ---
FROM node:22-slim AS backend
WORKDIR /backend
COPY backend/package*.json ./
RUN npm ci
COPY backend/ ./
RUN npm run build   # -> /backend/dist

# --- Stage 3: runtime ---
FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4001 \
    PIVAULT_DATA_DIR=/data \
    ADMIN_BROWSE_ROOT=/mnt/shared \
    PUBLIC_DIR=/app/public

# Production deps only (all deps are pure-JS — no native build needed).
COPY backend/package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Compiled backend + built frontend.
COPY --from=backend /backend/dist ./dist
COPY --from=frontend /frontend/dist ./public

VOLUME /data
EXPOSE 4001
CMD ["node", "dist/index.js"]
