#!/usr/bin/env python3
"""Bounded TCP connectivity/session diagnostic for owned or authorized hosts only."""
import argparse
import asyncio
import csv
import json
import socket
import time
from datetime import datetime, timezone
from pathlib import Path

MAX_TOTAL = 50000000000000000
MAX_CONCURRENCY = 100000000
MAX_PORTS = 5000000


def parse_args():
    p = argparse.ArgumentParser(description="Bounded TCP session diagnostic")
    p.add_argument("--host", required=True, help="Hostname or IP only; no URL or path")
    p.add_argument("--ports", default="443")
    p.add_argument("--total", type=int, default=20)
    p.add_argument("--concurrency", type=int, default=5)
    p.add_argument("--hold", type=float, default=1.0)
    p.add_argument("--timeout", type=float, default=3.0)
    p.add_argument("--confirm-authorized", action="store_true")
    p.add_argument("--json-report", default="tcp-session-report.json")
    p.add_argument("--csv-report", default="tcp-session-report.csv")
    return p.parse_args()


def validate(a):
    host = a.host.strip()
    if not a.confirm_authorized:
        raise ValueError("Explicit authorization confirmation is required.")
    if not host or "://" in host or "/" in host or any(c.isspace() for c in host):
        raise ValueError("Provide a hostname or IP address only, without URL/path.")
    try:
        ports = [int(x.strip()) for x in a.ports.split(",")]
    except ValueError:
        raise ValueError("Ports must be comma-separated integers.") from None
    if not ports or len(ports) > MAX_PORTS or len(set(ports)) != len(ports):
        raise ValueError(f"Provide 1..{MAX_PORTS} unique ports.")
    if any(not 1 <= x <= 65535 for x in ports):
        raise ValueError("Ports must be in range 1..65535.")
    if not 1 <= a.total <= MAX_TOTAL:
        raise ValueError(f"Total attempts must be 1..{MAX_TOTAL}.")
    if not 1 <= a.concurrency <= MAX_CONCURRENCY:
        raise ValueError(f"Concurrency must be 1..{MAX_CONCURRENCY}.")
    if not 0.5 <= a.hold <= 5:
        raise ValueError("Hold must be 0.5..5 seconds.")
    if not 0.5 <= a.timeout <= 5:
        raise ValueError("Timeout must be 0.5..5 seconds.")
    a.host = host
    a.ports = ports


async def run(a):
    sem = asyncio.Semaphore(a.concurrency)
    rows = []
    started = time.perf_counter()

    async def probe(index):
        port = a.ports[(index - 1) % len(a.ports)]
        row = {"id": index, "host": a.host, "port": port,
               "connected": False, "latency_ms": None, "error": None}
        async with sem:
            t0 = time.perf_counter()
            writer = None
            try:
                reader, writer = await asyncio.wait_for(
                    asyncio.open_connection(a.host, port), timeout=a.timeout
                )
                row["connected"] = True
                row["latency_ms"] = round((time.perf_counter() - t0) * 1000, 2)
                await asyncio.sleep(a.hold)
                writer.close()
                await writer.wait_closed()
            except Exception as exc:
                row["latency_ms"] = round((time.perf_counter() - t0) * 1000, 2)
                row["error"] = f"{type(exc).__name__}: {exc}"
                if writer is not None:
                    writer.close()
            rows.append(row)
            print(f"[{index}/{a.total}] {a.host}:{port} connected={row['connected']} "
                  f"latency={row['latency_ms']}ms error={row['error'] or '-'}", flush=True)

    await asyncio.gather(*(probe(i) for i in range(1, a.total + 1)))
    elapsed = round(time.perf_counter() - started, 2)
    rows.sort(key=lambda x: x["id"])
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "host": a.host, "ports": a.ports, "requested": a.total,
        "completed": len(rows), "connected": sum(r["connected"] for r in rows),
        "failed": sum(not r["connected"] for r in rows),
        "elapsed_seconds": elapsed, "results": rows,
    }
    Path(a.json_report).write_text(json.dumps(report, indent=2), encoding="utf-8")
    with open(a.csv_report, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=["id", "host", "port", "connected", "latency_ms", "error"])
        writer.writeheader()
        writer.writerows(rows)
    print(json.dumps({k: v for k, v in report.items() if k != "results"}, indent=2))
    return 0


def main():
    args = parse_args()
    try:
        validate(args)
        return asyncio.run(run(args))
    except (ValueError, OSError) as exc:
        print(f"Configuration error: {exc}")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
