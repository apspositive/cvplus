FROM node:20-alpine AS build

WORKDIR /app
COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
RUN npm install --workspace @cvgood/web --workspace @cvgood/shared

COPY packages/shared packages/shared
COPY apps/web apps/web
RUN npm run build --workspace @cvgood/web

FROM nginx:alpine
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
