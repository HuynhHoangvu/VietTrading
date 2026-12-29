# Ảnh dùng chung cho api, worker, migrate, seed (build context = thư mục gốc repo)
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=/app
WORKDIR /app
COPY services/api/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY services/api ./services/api
COPY services/collector/__init__.py services/collector/common.py services/collector/marketdata.py services/collector/seed.py services/collector/seed_fx.py services/collector/fx_model.py services/collector/basis.py services/collector/okx_catalog.json ./services/collector/
COPY services/engine/analysis ./services/engine/analysis
COPY libs ./libs
COPY db ./db
COPY contracts/schema.sql ./contracts/schema.sql
COPY scripts/seed_demo.py scripts/seed_demo_broker.py scripts/seed_demo_positions.py scripts/seed_demo_history.py ./scripts/
COPY services/gateway/scenarios ./services/gateway/scenarios
COPY services/gateway/fx_anchor.json services/gateway/basis_contracts.json ./services/gateway/
RUN useradd -r -u 10001 app && chown -R app /app
USER app
EXPOSE 8000
CMD ["uvicorn", "--factory", "services.api.core:create_app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*", "--log-config", "services/api/log_config.json"]
