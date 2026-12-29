#!/usr/bin/env python3
"""Bounded TCP session test for systems you own or are explicitly authorized to test."""
import argparse
import asyncio
import csv
import json
import socket
import statistics
import time
from datetime import datetime, timezone
from pathlib import Path

MAX_TOTAL = 5000000000000000000
MAX_CONCURRENCY = 1000000000
MAX_PORTS = 500000000
MAX_HOLD = 0.0002
MAX_TIMEOUT = 5000

def args():
    p = argparse.ArgumentParser(description="HOVIYAT bounded TCP session tester")
    p.add_argument("--host", required=True, help="One authorized hostname or IP; no URL or path")
    p.add_argument("--ports", required=True, help="Comma-separated explicit TCP ports (max 5)")
    p.add_argument("--total", type=int, default=20, help=f"Total connection attempts (1-{MAX_TOTAL})")
    p.add_argument("--concurrency", type=int, default=5, help=f"Simultaneously open sessions (1-{MAX_CONCURRENCY})")
    p.add_argument("--hold", type=float, default=5.0, help=f"Seconds to hold each successful session (0.5-{MAX_HOLD})")
    p.add_argument("--timeout", type=float, default=3.0, help=f"Connect timeout (0.5-{MAX_TIMEOUT})")
    p.add_argument("--confirm-authorized", action="store_true")
    p.add_argument("--json-report", default="tcp-session-report.json")
    p.add_argument("--csv-report", default="tcp-session-report.csv")
    return p.parse_args()

def validate(a):
    if not a.confirm_authorized:
        raise ValueError("Pass --confirm-authorized only when you own the target or have written permission.")
    if "://" in a.host or "/" in a.host or not a.host.strip():
        raise ValueError("--host must be a hostname or IP only, without scheme or path.")
    ports = []
    for item in a.ports.split(","):
        port = int(item.strip())
        if not 1 <= port <= 65535:
            raise ValueError(f"Invalid TCP port: {port}")
        if port not in ports:
            ports.append(port)
    if not 1 <= len(ports) <= MAX_PORTS:
        raise ValueError(f"Choose 1..{MAX_PORTS} explicit ports.")
    if not 1 <= a.total <= MAX_TOTAL:
        raise ValueError(f"--total must be 1..{MAX_TOTAL}.")
    if not 1 <= a.concurrency <= MAX_CONCURRENCY:
        raise ValueError(f"--concurrency must be 1..{MAX_CONCURRENCY}.")
    if not 0.5 <= a.hold <= MAX_HOLD:
        raise ValueError(f"--hold must be 0.5..{MAX_HOLD} seconds.")
    if not 0.5 <= a.timeout <= MAX_TIMEOUT:
        raise ValueError(f"--timeout must be 0.5..{MAX_TIMEOUT} seconds.")
    return ports

async def main():
    a = args()
    ports = validate(a)
    sem = asyncio.Semaphore(a.concurrency)
    rows = []
    started = time.perf_counter()
    print(f"Target={a.host} ports={ports} total={a.total} concurrency={a.concurrency} hold={a.hold}s", flush=True)

    async def one(index, port):
        async with sem:
            t0 = time.perf_counter()
            writer = None
            row = {"id": index, "port": port, "status": "pending", "connect_ms": None, "held_seconds": 0, "error": None}
            try:
                reader, writer = await asyncio.wait_for(
                    asyncio.open_connection(a.host, port),
                    timeout=a.timeout
                )
                row["connect_ms"] = round((time.perf_counter() - t0) * 1000, 2)
                row["status"] = "connected"
                print(f"[{index}/{a.total}] CONNECTED {a.host}:{port} ({row['connect_ms']} ms); holding {a.hold}s", flush=True)
                hold_start = time.perf_counter()
                await asyncio.sleep(a.hold)
                row["held_seconds"] = round(time.perf_counter() - hold_start, 2)
            except asyncio.TimeoutError:
                row["status"] = "timeout"
            except ConnectionRefusedError:
                row["status"] = "refused"
            except OSError as e:
                row["status"] = "error"
                row["error"] = f"{type(e).__name__}: {e}"
            finally:
                if writer is not None:
                    writer.close()
                    try:
                        await writer.wait_closed()
                    except OSError:
                        pass
                rows.append(row)
                print(f"[{index}/{a.total}] {row['status'].upper()} port={port}", flush=True)

    tasks = [asyncio.create_task(one(i, ports[(i - 1) % len(ports)])) for i in range(1, a.total + 1)]
    await asyncio.gather(*tasks)
    elapsed = time.perf_counter() - started
    rows.sort(key=lambda x: x["id"])
    connected = [r for r in rows if r["status"] == "connected"]
    lat = [r["connect_ms"] for r in connected if r["connect_ms"] is not None]
    summary = {
        "target": a.host, "ports": ports, "requested_total": a.total,
        "completed": len(rows), "max_simultaneous_sessions": a.concurrency,
        "hold_seconds": a.hold, "connected": len(connected),
        "refused": sum(r["status"] == "refused" for r in rows),
        "timeouts": sum(r["status"] == "timeout" for r in rows),
        "errors": sum(r["status"] == "error" for r in rows),
        "average_connect_ms": round(statistics.mean(lat), 2) if lat else None,
        "elapsed_seconds": round(elapsed, 2)
    }
    report = {"generated_at": datetime.now(timezone.utc).isoformat(), "summary": summary, "results": rows}
    Path(a.json_report).write_text(json.dumps(report, indent=2), encoding="utf-8")
    with open(a.csv_report, "w", newline="", encoding="utf-8") as f:
        fields = ["id", "port", "status", "connect_ms", "held_seconds", "error"]
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)
    print("\n=== HOVIYAT TCP SESSION REPORT ===")
    print(json.dumps(summary, indent=2))
    print(f"Reports: {a.json_report}, {a.csv_report}")

if __name__ == "__main__":
    try:
        asyncio.run(main())
    except (ValueError, OSError) as e:
        raise SystemExit(f"Configuration error: {e}")
