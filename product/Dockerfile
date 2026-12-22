FROM nginx:alpine

# Главный файл копируем под стандартным именем index.html.
# Кавычки и квадратные скобки нужны из-за пробелов/скобок/кириллицы в имени.
COPY index.html /usr/share/nginx/html/index.html

# Копируем всю папку assets (audio, covers, routes) с сохранением структуры
COPY assets/ /usr/share/nginx/html/assets/

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
