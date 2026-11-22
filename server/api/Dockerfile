FROM node:22-alpine

WORKDIR /app

# 只装生产依赖；用国内镜像，国内服务器拉包更快
COPY package.json ./
RUN npm install --omit=dev --registry=https://registry.npmmirror.com

COPY src ./src

ENV PORT=8080
EXPOSE 8080

CMD ["node", "src/server.js"]
