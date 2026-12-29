# Đồng bộ nến định kỳ (scripts/candle_sync.py). Build context = thư mục gốc repo. Chỉ gọi API công khai của sàn, không cần khoá.
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=/app
WORKDIR /app
RUN pip install --no-cache-dir "pymysql>=1.1" "ccxt>=4.3" "requests>=2.31" "redis>=5.0"
COPY services/collector/__init__.py services/collector/common.py services/collector/incremental.py services/collector/sources.py services/collector/seed_fx.py services/collector/fx_model.py services/collector/basis.py services/collector/news.py ./services/collector/
COPY services/gateway/fx_anchor.json services/gateway/basis_contracts.json ./services/gateway/
COPY db ./db
COPY libs/__init__.py libs/heartbeat.py ./libs/
COPY contracts/schema.sql ./contracts/schema.sql
COPY scripts/candle_sync.py scripts/news_sync.py ./scripts/
RUN useradd -r -u 10001 app && chown -R app /app
USER app
CMD ["python", "scripts/candle_sync.py", "--loop", "5"]
