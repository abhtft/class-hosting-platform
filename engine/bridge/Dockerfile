# The bridge: a small Python service (bridge.py). No port is published: n8n reaches it inside Docker's network only.
FROM python:3.12-slim
RUN pip install --no-cache-dir boto3==1.35.99 && useradd --create-home bridge
WORKDIR /app
COPY bridge.py .
USER bridge
CMD ["python", "-u", "bridge.py"]
