#!/usr/bin/env python3
"""Bounded TCP connectivity diagnostic for explicitly authorized hosts only.

This tool only opens TCP connections and closes them after a short hold.
It does not send application payloads or generate an unrestricted traffic load.
"""
import argparse
import asyncio
import csv
import ipaddress
import json
import socket
import sys
import time
from datetime import datetime, timezone
from pathlib import Path


MAX_PORTS = 5
MAX_ATTEMPTS = 50
MAX_CONCURRENCY = 10
MAX_HOLD_SECONDS = 5.0
MAX_TIMEOUT_SECONDS = 5.0


def parse_args():
    parser = argparse.ArgumentParser(description="Bounded authorized TCP connectivity check")
    parser.add_argument("--host", required=True, help="One DNS hostname or IP address")
    parser.add_argument("--ports", default="443", help="Comma-separated TCP ports (maximum 5)")
    parser.add_argument("--total", type=int, default=20, help=f"Total attempts (1..{MAX_ATTEMPTS})")
    parser.add_argument("--concurrency", type=int, default=5, help=f"Parallel connections (1..{MAX_CONCURRENCY})")
    parser.add_argument("--hold", type=float, default=1.0, help=f"Hold successful connections (0.5..{MAX_HOLD_SECONDS}s)")
    parser.add_argument("--timeout", type=float, default=3.0, help=f"Connect timeout (0.5..{MAX_TIMEOUT_SECONDS}s)")
    parser.add_argument("--confirm-authorized", action="store_true", help="Confirm ownership or explicit authorization")
    parser.add_argument("--json-report", default="tcp-session-report.json")
    parser.add_argument("--csv-report", default="tcp-session-report.csv")
    return parser.parse_args()


def validate(args):
    if not args.confirm_authorized:
        raise ValueError("Use only a host you own or are explicitly authorized to test; pass --confirm-authorized.")
    host = args.host.strip()
    if not host or any(ch in host for ch in "/\\@?#") or "://" in host or any(ch.isspace() for ch in host):
        raise ValueError("--host must be one hostname or IP address, not a URL or path.")
    try:
        ipaddress.ip_address(host.strip("[]"))
        normalized_host = host.strip("[]")
    except ValueError:
        try:
            normalized_host = host.encode("idna").decode("ascii").rstrip(".")
        except UnicodeError as exc:
            raise ValueError("Invalid internationalized hostname.") from exc
        if not normalized_host or len(normalized_host) > 253:
            raise ValueError("Invalid hostname length.")
        labels = normalized_host.split(".")
        if any(not label or len(label) > 63 or label.startswith("-") or label.endswith("-") for label in labels):
            raise ValueError("Invalid DNS hostname.")
        if any(not all(ch.isalnum() or ch == "-" for ch in label) for label in labels):
            raise ValueError("Invalid DNS hostname characters.")
    ports = []
    for part in args.ports.split(","):
        part = part.strip()
        if not part:
            continue
        try:
            port = int(part)
        except ValueError as exc:
            raise ValueError("Ports must be integers.") from exc
        if not 1 <= port <= 65535:
            raise ValueError("TCP ports must be in range 1..65535.")
        if port in ports:
            raise ValueError("Duplicate TCP ports are not allowed.")
        ports.append(port)
    if not 1 <= len(ports) <= MAX_PORTS:
        raise ValueError(f"Choose between 1 and {MAX_PORTS} TCP ports.")
    if not 1 <= args.total <= MAX_ATTEMPTS:
        raise ValueError(f"--total must be in range 1..{MAX_ATTEMPTS}.")
    if not 1 <= args.concurrency <= MAX_CONCURRENCY:
        raise ValueError(f"--concurrency must be in range 1..{MAX_CONCURRENCY}.")
    if not 0.5 <= args.hold <= MAX_HOLD_SECONDS:
        raise ValueError(f"--hold must be in range 0.5..{MAX_HOLD_SECONDS} seconds.")
    if not 0.5 <= args.timeout <= MAX_TIMEOUT_SECONDS:
        raise ValueError(f"--timeout must be in range 0.5..{MAX_TIMEOUT_SECONDS} seconds.")
    args.host = normalized_host
    args.parsed_ports = ports


async def run(args):
    semaphore = asyncio.Semaphore(args.concurrency)
    results = []
    started = time.perf_counter()

    async def one(number, port):
        async with semaphore:
            row = {
                "attempt": number,
                "host": args.host,
                "port": port,
                "connected": False,
                "elapsed_ms": None,
                "error": None,
            }
            writer = None
            t0 = time.perf_counter()
            try:
                reader, writer = await asyncio.wait_for(
                    asyncio.open_connection(args.host, port),
                    timeout=args.timeout,
                )
                row["connected"] = True
                await asyncio.sleep(args.hold)
                writer.close()
                await writer.wait_closed()
            except asyncio.CancelledError:
                if writer:
                    writer.close()
                raise
            except (OSError, asyncio.TimeoutError, socket.gaierror) as exc:
                row["error"] = f"{type(exc).__name__}: {exc}"
                if writer:
                    writer.close()
            finally:
                row["elapsed_ms"] = round((time.perf_counter() - t0) * 1000, 2)
                results.append(row)
                print(
                    f"[{number:02d}/{args.total}] {args.host}:{port} "
                    f"connected={row['connected']} elapsed={row['elapsed_ms']}ms "
                    f"error={row['error'] or '-'}",
                    flush=True,
                )

    tasks = [
        asyncio.create_task(one(index, args.parsed_ports[(index - 1) % len(args.parsed_ports)]))
        for index in range(1, args.total + 1)
    ]
    try:
        await asyncio.wait_for(asyncio.gather(*tasks), timeout=180)
    except (asyncio.TimeoutError, KeyboardInterrupt):
        for task in tasks:
            if not task.done():
                task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        print("Diagnostic stopped; partial results retained.", file=sys.stderr)

    elapsed = round(time.perf_counter() - started, 2)
    rows = sorted(results, key=lambda item: item["attempt"])
    summary = {
        "attempted": len(rows),
        "connected": sum(1 for row in rows if row["connected"]),
        "failed": sum(1 for row in rows if not row["connected"]),
        "elapsed_seconds": elapsed,
        "maximum_attempts": MAX_ATTEMPTS,
        "maximum_concurrency": MAX_CONCURRENCY,
    }
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "host": args.host,
        "ports": args.parsed_ports,
        "authorization_confirmed": True,
        "summary": summary,
        "results": rows,
    }
    Path(args.json_report).write_text(json.dumps(report, indent=2), encoding="utf-8")
    with open(args.csv_report, "w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=["attempt", "host", "port", "connected", "elapsed_ms", "error"])
        writer.writeheader()
        writer.writerows(rows)
    print(json.dumps(summary, indent=2))
    return 0 if rows else 1


def main():
    args = parse_args()
    try:
        validate(args)
        return asyncio.run(run(args))
    except KeyboardInterrupt:
        print("Emergency stop requested.", file=sys.stderr)
        return 130
    except (ValueError, OSError) as exc:
        print(f"Configuration error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
