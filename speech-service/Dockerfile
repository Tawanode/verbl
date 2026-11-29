FROM python:3.11-slim

WORKDIR /srv/speech
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libsndfile1 && rm -rf /var/lib/apt/lists/*
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY server.py ./

ENV HOST=0.0.0.0
ENV PORT=8001
ENV VERBL_WHISPER_MODEL=small
ENV VERBL_WHISPER_DEVICE=auto

EXPOSE 8001
CMD ["python", "server.py"]
