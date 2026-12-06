FROM node:22-bookworm-slim AS node-build
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/backend/package.json apps/backend/package.json
COPY apps/frontend/package.json apps/frontend/package.json
RUN npm ci

COPY apps/backend apps/backend
COPY apps/frontend apps/frontend

WORKDIR /app/apps/backend
RUN npx prisma generate && npm run build

WORKDIR /app
ARG VITE_API_BASE_URL=/api
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
RUN npm run build --workspace @lra/frontend

FROM node:22-bookworm-slim AS ai-build
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-venv python3-pip \
    && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /app/ai-venv \
    && /app/ai-venv/bin/pip install --no-cache-dir --upgrade pip
COPY services/ai-service/requirements.txt /tmp/requirements.txt
RUN /app/ai-venv/bin/pip install --no-cache-dir -r /tmp/requirements.txt

FROM node:22-bookworm-slim AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SERVE_FRONTEND=true \
    FRONTEND_DIST_DIR=/app/apps/frontend/dist \
    RUN_WORKER_IN_PROCESS=true \
    AI_SERVICE_HOST=127.0.0.1 \
    AI_SERVICE_PORT=8001 \
    AI_SERVICE_URL=http://127.0.0.1:8001

COPY --from=node-build /app/package.json /app/package.json
COPY --from=node-build /app/node_modules /app/node_modules
COPY --from=node-build /app/apps/backend/dist /app/apps/backend/dist
COPY --from=node-build /app/apps/backend/prisma /app/apps/backend/prisma
COPY --from=node-build /app/apps/backend/package.json /app/apps/backend/package.json
COPY --from=node-build /app/apps/frontend/dist /app/apps/frontend/dist
COPY --from=ai-build /app/ai-venv /app/ai-venv
COPY services/ai-service/app /app/services/ai-service/app
COPY scripts/start-antideploy.sh /app/scripts/start-antideploy.sh

RUN sed -i 's/\r$//' /app/scripts/start-antideploy.sh \
    && chmod +x /app/scripts/start-antideploy.sh \
    && ln -s /app/apps/backend/prisma /app/prisma

EXPOSE 4000
CMD ["/app/scripts/start-antideploy.sh"]
