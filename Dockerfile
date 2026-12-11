# The game in one container: the web app, REST API and Socket.IO on one port, the graph read-only from the repo.
# Debian 13 (trixie): Relate's Linux library needs glibc 2.39 or newer, and Render's native Node runtime
# (Debian 12, glibc 2.36) is too old for it.
FROM node:22-trixie-slim
WORKDIR /app

# dependencies first, so code changes don't reinstall them (dev dependencies too: Vite builds, tsx runs the server)
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --include=dev --no-audit --no-fund

COPY . .
RUN npm run build

# Render sets PORT (10000 by default); listen on every interface
ENV HOST=0.0.0.0 PORT=10000
EXPOSE 10000
CMD ["npm", "start"]
