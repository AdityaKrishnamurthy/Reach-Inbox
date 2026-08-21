# Builds the backend image used by both the API and the standalone worker.
# Build from the repository root: docker build -f backend/Dockerfile .
FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --workspace=backend --include-workspace-root=false
COPY backend backend
RUN npm run build --workspace=backend
ENV NODE_ENV=production
CMD ["node", "backend/dist/index.js"]
