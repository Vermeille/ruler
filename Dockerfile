FROM nginx:stable-alpine
COPY deploy/executive-office/ /usr/share/nginx/html/
COPY deploy/executive-office/narrative.html /usr/share/nginx/html/index.html
EXPOSE 80
