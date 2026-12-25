# One container serves the pages and the API, so there is one address and no cross-origin setup.
FROM node:24-slim AS pages
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
# Public by design: it identifies the app to Google and is not a secret. Empty hides the feature.
ARG VITE_GOOGLE_CLIENT_ID=""
ENV VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID
RUN npm run build

FROM python:3.12-slim
WORKDIR /srv
ENV PYTHONUNBUFFERED=1 SHIFTREACH_DATA_DIR=/data SHIFTREACH_WEB_DIR=/srv/web
COPY backend/pyproject.toml backend/constraints.txt ./
COPY backend/app ./app
RUN pip install --no-cache-dir --no-compile -c constraints.txt . \
    && useradd --system --uid 10001 shiftrun && mkdir /data && chown shiftrun /data
COPY --from=pages /build/dist ./web
USER shiftrun
VOLUME /data
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
    CMD ["python", "-c", "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/', timeout=4)"]
# One worker: each would hold its own copy of the timetable. No access log: nothing about people.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
