# ---- build stage ----
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json ./
RUN npm install --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev

# ---- runtime stage ----
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server.ts ./server.ts
COPY --from=build /app/serverCrypto.ts ./serverCrypto.ts
COPY --from=build /app/serverMedia.ts ./serverMedia.ts
COPY --from=build /app/firebase-applet-config.json ./firebase-applet-config.json
EXPOSE 3000
CMD ["npm", "start"]
