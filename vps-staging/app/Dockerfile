# EZRAB staging — image runtime saja. Build Vite TIDAK terjadi di sini:
# dist/ dibangun di luar (CI/lokal) lalu ikut artefak. Server t3.small
# (RAM 2 GB) hanya menjalankan Node, tidak pernah membangun.
FROM node:20-alpine

WORKDIR /app

# Dependensi runtime handler api/ (satu-satunya: @supabase/supabase-js).
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force

COPY server.mjs ./
COPY api ./api
COPY dist ./dist

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

# Batas heap Node konservatif untuk t3.small; handler AI menunggu
# jaringan, bukan memori besar.
CMD ["node", "--max-old-space-size=512", "server.mjs"]
