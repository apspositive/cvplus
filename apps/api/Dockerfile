FROM node:20-alpine

WORKDIR /app
COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN npm install --workspace @cvgood/api --workspace @cvgood/shared

COPY packages/shared packages/shared
COPY apps/api apps/api

EXPOSE 4000
CMD ["npm", "run", "start", "--workspace", "@cvgood/api"]
