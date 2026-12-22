"""Danh mục Yahoo phải khớp ở ba nơi: file của gateway Go (services/gateway/yahoo_symbols.json), seed Python (YAHOO_INSTRUMENTS, TERM_CONTRACTS, BASIS_PERPETUAL)
và không có mã nào do hai nguồn cùng phát. Không gọi mạng."""
import json
from pathlib import Path

from services.collector.seed import BASIS_PERPETUAL, TERM_CONTRACTS, YAHOO_INSTRUMENTS

CFG = json.loads((Path(__file__).resolve().parent.parent / 'services' / 'gateway' / 'yahoo_symbols.json').read_text(encoding='utf-8'))


def test_gateway_file_matches_seed():
    gw = {s['symbol']: s['yahoo'] for s in CFG['symbols']}
    seed = {sym: ssym for sym, ssym, _ in YAHOO_INSTRUMENTS}
    seed.update({r[0]: r[12] for r in TERM_CONTRACTS})
    seed[BASIS_PERPETUAL[0]] = BASIS_PERPETUAL[2]
    assert gw == seed


def test_no_fabricated_sources_in_production_compose():
    compose = (Path(__file__).resolve().parent.parent / 'docker-compose.platform.yml').read_text(encoding='utf-8')
    line = next(l for l in compose.splitlines() if 'GATEWAY_SOURCE:' in l)
    default = line.split(':-', 1)[1].split('}', 1)[0]
    assert set(default.split(',')) == {'okx', 'yahoo'}, default
    dockerfile = (Path(__file__).resolve().parent.parent / 'services' / 'gateway' / 'Dockerfile').read_text(encoding='utf-8')
    for fake in ('scenarios', 'fx_anchor', 'basis_contracts'):
        assert not any(l.startswith('COPY') and fake in l for l in dockerfile.splitlines()), fake
