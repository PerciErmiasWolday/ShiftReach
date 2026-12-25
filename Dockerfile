# Two images come out of this file:
#   app     the server, or the refresh job, without root (compose.yaml)
#   single  both in one container, for hosts where only one may use the disk (fly.toml)
#
# One container serves the pages and the API, so there is one address and no cross-origin setup.
FROM node:24-slim AS pages
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
# Public by design: it identifies the app to Google and is not a secret. Empty hides the feature.
ARG VITE_GOOGLE_CLIENT_ID=""
# Where reports go: an email address or an https form. Visible to everyone who opens the page.
ARG VITE_FEEDBACK_TO=""
# Public as well, for Outlook.
ARG VITE_MICROSOFT_CLIENT_ID=""
ENV VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID VITE_FEEDBACK_TO=$VITE_FEEDBACK_TO \
    VITE_MICROSOFT_CLIENT_ID=$VITE_MICROSOFT_CLIENT_ID
RUN npm run build

FROM python:3.12-slim AS app
WORKDIR /srv
ENV PYTHONUNBUFFERED=1 SHIFTREACH_DATA_DIR=/data SHIFTREACH_WEB_DIR=/srv/web
COPY backend/pyproject.toml backend/constraints.txt ./
COPY backend/app ./app
RUN pip install --no-cache-dir --no-compile -c constraints.txt . \
    && useradd --system --uid 10001 shiftrun && mkdir /data /sync && chown shiftrun /data /sync
COPY --from=pages /build/dist ./web
USER shiftrun
VOLUME /data
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
    CMD ["python", "-c", "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/api/v1/health/live', timeout=4)"]
# One worker: each would hold its own copy of the timetable. No access log: nothing about people.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]

FROM app AS single
COPY deploy/start-single.sh /srv/start-single.sh
# Only to take over a new disk. start-single.sh gives up root before it starts anything.
USER root
CMD ["sh", "/srv/start-single.sh"]
