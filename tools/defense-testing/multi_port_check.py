#!/usr/bin/env python3
"""
HOVIYAT controlled HTTP load-test client.

Use only against infrastructure you own or have explicit permission to test.
This is a bounded staging load test, not an unrestricted traffic generator.

Install:
    pip install aiohttp

Example:
    python multi_port_check.py --url https://staging.example.test/health \
      --requests 100 --concurrency 10 --interval 0.1 --confirm-authorized

Write methods require --enable-test-writes and --confirm-test-endpoint.
"""
import argparse
import asyncio
import csv
import json
import statistics
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

import aiohttp

# Safety ceilings: intentionally finite.
MAX_REQUESTS = 500
MAX_CONCURRENCY = 20
MIN_INTERVAL = 0.05
MAX_TIMEOUT = 30.0
MAX_RESPONSE_BYTES = 1_048_576
MAX_REDIRECTS = 5
METHODS = {"GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"}
WRITE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


def parse_args():
    p = argparse.ArgumentParser(description="HOVIYAT controlled HTTP load test")
    p.add_argument("--url", required=True)
    p.add_argument("--method", default="GET", choices=sorted(METHODS))
    p.add_argument("--requests", type=int, default=50)
    p.add_argument("--concurrency", type=int, default=5)
    p.add_argument("--interval", type=float, default=0.1,
                   help="Global minimum gap between request starts, in seconds.")
    p.add_argument("--timeout", type=float, default=10.0)
    p.add_argument("--connection", choices=("keep-alive", "close"), default="keep-alive")
    p.add_argument("--header", action="append", default=[], help="Header as 'Name: value'.")
    p.add_argument("--data", help="JSON payload for a test endpoint.")
    p.add_argument("--enable-test-writes", action="store_true")
    p.add_argument("--confirm-test-endpoint", action="store_true")
    p.add_argument("--follow-redirects", action="store_true")
    p.add_argument("--json-report")
    p.add_argument("--csv-report")
    p.add_argument("--confirm-authorized", action="store_true")
    return p.parse_args()


def validate(a):
    u = urlsplit(a.url)
    if not a.confirm_authorized:
        raise ValueError("Add --confirm-authorized only for a system you own or are authorized to test.")
    if u.scheme != "https" or not u.hostname:
        raise ValueError("Use one absolute HTTPS endpoint.")
    if u.username or u.password:
        raise ValueError("Do not put credentials in the URL.")
    if not 1 <= a.requests <= MAX_REQUESTS:
        raise ValueError(f"--requests must be 1..{MAX_REQUESTS}.")
    if not 1 <= a.concurrency <= MAX_CONCURRENCY:
        raise ValueError(f"--concurrency must be 1..{MAX_CONCURRENCY}.")
    if not MIN_INTERVAL <= a.interval <= 60:
        raise ValueError(f"--interval must be {MIN_INTERVAL}..60 seconds.")
    if not 0.1 <= a.timeout <= MAX_TIMEOUT:
        raise ValueError(f"--timeout must be 0.1..{MAX_TIMEOUT} seconds.")
    if a.method in WRITE_METHODS:
        if not (a.enable_test_writes and a.confirm_test_endpoint):
            raise ValueError("Write methods require --enable-test-writes and --confirm-test-endpoint.")
        if a.method in {"POST", "PUT", "PATCH"} and a.data is None:
            raise ValueError("POST/PUT/PATCH require --data with a test JSON payload.")
    a.payload = json.loads(a.data) if a.data is not None else None
    a.headers = {}
    for raw in a.header:
        if ":" not in raw:
            raise ValueError(f"Invalid header: {raw!r}")
        k, v = raw.split(":", 1)
        if not k.strip() or "\r" in k or "\n" in k or "\r" in v or "\n" in v:
            raise ValueError("Invalid header name or value.")
        if k.strip().lower() in {"host", "content-length", "connection", "transfer-encoding"}:
            raise ValueError(f"Header {k.strip()} is managed by the client.")
        a.headers[k.strip()] = v.strip()


async def read_capped(response):
    body = bytearray()
    truncated = False
    async for chunk in response.content.iter_chunked(65536):
        remaining = MAX_RESPONSE_BYTES - len(body)
        if len(chunk) > remaining:
            body.extend(chunk[:remaining])
            truncated = True
            response.close()
            break
        body.extend(chunk)
    return len(body), truncated


async def run(a):
    sem = asyncio.Semaphore(a.concurrency)
    pace_lock = asyncio.Lock()
    next_start = 0.0
    results = []
    started_all = time.perf_counter()
    timeout = aiohttp.ClientTimeout(total=a.timeout)
    connector = aiohttp.TCPConnector(
        limit=a.concurrency, limit_per_host=a.concurrency,
        force_close=(a.connection == "close")
    )
    headers = {"User-Agent": "HOVIYAT-Controlled-LoadTest/1.0", **a.headers}

    async with aiohttp.ClientSession(
        timeout=timeout, connector=connector, headers=headers, trust_env=False
    ) as session:
        async def one(i):
            nonlocal next_start
            async with sem:
                async with pace_lock:
                    now = asyncio.get_running_loop().time()
                    delay = max(0.0, next_start - now)
                    if delay:
                        await asyncio.sleep(delay)
                    next_start = asyncio.get_running_loop().time() + a.interval

                t0 = time.perf_counter()
                row = {"id": i, "method": a.method, "status": None,
                       "latency_ms": None, "response_bytes": 0,
                       "truncated": False, "error": None}
                try:
                    async with session.request(
                        a.method, a.url, json=a.payload, allow_redirects=a.follow_redirects,
                        max_redirects=MAX_REDIRECTS
                    ) as response:
                        row["status"] = response.status
                        row["response_bytes"], row["truncated"] = await read_capped(response)
                except asyncio.CancelledError:
                    raise
                except Exception as e:
                    row["error"] = f"{type(e).__name__}: {e}"
                row["latency_ms"] = round((time.perf_counter() - t0) * 1000, 2)
                results.append(row)
                print(f"[{i:03d}/{a.requests}] status={row['status']} "
                      f"latency={row['latency_ms']}ms error={row['error'] or '-'}", flush=True)

        tasks = [asyncio.create_task(one(i)) for i in range(1, a.requests + 1)]
        try:
            await asyncio.gather(*tasks)
        except (KeyboardInterrupt, asyncio.CancelledError):
            for task in tasks:
                if not task.done():
                    task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            print("Stopped; partial results retained.", file=sys.stderr)

    elapsed = time.perf_counter() - started_all
    rows = sorted(results, key=lambda x: x["id"])
    lat = sorted(x["latency_ms"] for x in rows if x["latency_ms"] is not None)
    ok = sum(x["status"] is not None and 200 <= x["status"] < 400 for x in rows)
    errors = sum(x["error"] is not None for x in rows)
    p95 = lat[max(0, min(len(lat) - 1, int(0.95 * len(lat) + 0.999) - 1))] if lat else None
    summary = {
        "requested": a.requests, "completed": len(rows), "successful_http": ok,
        "transport_errors": errors, "average_latency_ms": round(statistics.mean(lat), 2) if lat else None,
        "p95_latency_ms": p95, "elapsed_seconds": round(elapsed, 2),
        "requests_per_second": round(len(rows) / elapsed, 2) if elapsed else None,
    }
    print("\n=== HOVIYAT LOAD TEST SUMMARY ===")
    print(json.dumps(summary, indent=2))
    report = {"generated_at": datetime.now(timezone.utc).isoformat(),
              "target": a.url, "method": a.method, "summary": summary, "results": rows}
    if a.json_report:
        Path(a.json_report).write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(f"JSON report saved: {a.json_report}")
    if a.csv_report:
        fields = ["id", "method", "status", "latency_ms", "response_bytes", "truncated", "error"]
        with open(a.csv_report, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=fields)
            w.writeheader()
            w.writerows(rows)
        print(f"CSV report saved: {a.csv_report}")
    return 0


def main():
    a = parse_args()
    try:
        validate(a)
        return asyncio.run(run(a))
    except KeyboardInterrupt:
        print("Emergency stop requested.", file=sys.stderr)
        return 130
    except (ValueError, OSError, json.JSONDecodeError) as e:
        print(f"Configuration/report error: {e}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
