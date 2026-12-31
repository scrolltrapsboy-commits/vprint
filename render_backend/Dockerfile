FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DEBIAN_FRONTEND=noninteractive

# Install the native tools required by the single combined service.
RUN apt-get update && apt-get install -y --no-install-recommends \
    nodejs npm \
    libreoffice-impress libreoffice-writer \
    fonts-liberation fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY render_backend/requirements.txt ./render_backend/requirements.txt
RUN pip install --no-cache-dir -r render_backend/requirements.txt

COPY . .

EXPOSE 10000
CMD ["node", "server.js"]
