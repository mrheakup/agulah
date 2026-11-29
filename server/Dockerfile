# Агуулах онлайн сервер — Docker
#   docker build -f server/Dockerfile -t agulah .
#   docker run -d -p 3000:3000 -v agulah-data:/data -e AGULAH_ADMIN_PASS=<нууц үг> --name agulah agulah
#   Нэмэлт хэрэглэгч: docker exec agulah node server/server.js adduser nyarav <нууц үг> ro
FROM node:20-alpine
WORKDIR /app
COPY lib ./lib
COPY server ./server
COPY agulah.html ./
ENV AGULAH_DATA=/data PORT=3000
VOLUME /data
EXPOSE 3000
CMD ["node", "server/server.js"]
