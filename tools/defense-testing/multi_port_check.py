#!/usr/bin/env python3
"""
HOVIYAT controlled HTTP smoke/load check.

This is intentionally conservative: one target URL, sequential requests,
a minimum one-second interval, and a hard limit of 30 requests per run.
It does not spoof browser fingerprints, rotate identities, bypass defenses,
scan ports, or generate high concurrency.

Usage:
  pip install aiohttp
  python multi_port_check.py --url https://YOUR-HOVIYAT-DOMAIN/health --confirm-authorized
  python multi_port_check.py --url https://YOUR-HOVIYAT-DOMAIN/ --requests 20 --interval 1.5 --confirm-authorized
"""

import argparse
import asyncio
import sys
import time
from urllib.parse import urlparse

import aiohttp

HARD_MAX_REQUESTS = 30
MIN_INTERVAL_SECONDS = 1.0
MAX_TIMEOUT_SECONDS = 10.0
USER_AGENT = "HOVIYAT-Controlled-Test/1.0 (authorized, low-rate diagnostic)"


def parse_args():
    parser = argparse.ArgumentParser(
        description="Run a low-rate, transparent HTTP check against one authorized HOVIYAT endpoint."
    )
    parser.add_argument("--url", required=True, help="Exact URL of an endpoint you own or are authorized to test.")
    parser.add_argument("--requests", type=int, default=10, help=f"Number of requests (1-{HARD_MAX_REQUESTS}; default: 10).")
    parser.add_argument("--interval", type=float, default=1.5, help="Seconds between request starts (minimum: 1.0).")
    parser.add_argument("--timeout", type=float, default=8.0, help=f"Per-request timeout (maximum: {MAX_TIMEOUT_SECONDS}).")
    parser.add_argument("--confirm-authorized", action="store_true", help="Confirm that you own the target or have written permission.")
    return parser.parse_args()


def validate(args):
    parsed = urlparse(args.url)
    if not args.confirm_authorized:
        raise ValueError("Safety confirmation required: add --confirm-authorized only for a target you own or are authorized to test.")
    if parsed.scheme != "https" and not (
        parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    ):
        raise ValueError("Use HTTPS. Plain HTTP is permitted only for localhost.")
    if not parsed.hostname:
        raise ValueError("The URL must include a valid hostname.")
    if args.requests < 1 or args.requests > HARD_MAX_REQUESTS:
        raise ValueError(f"--requests must be between 1 and {HARD_MAX_REQUESTS}.")
    if args.interval < MIN_INTERVAL_SECONDS:
        raise ValueError(f"--interval cannot be lower than {MIN_INTERVAL_SECONDS} second.")
    if args.timeout <= 0 or args.timeout > MAX_TIMEOUT_SECONDS:
        raise ValueError(f"--timeout must be between 0 and {MAX_TIMEOUT_SECONDS} seconds.")


async def run(args):
    timeout = aiohttp.ClientTimeout(total=args.timeout)
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/json;q=0.9,*/*;q=0.8",
    }

    results = []
    started = time.perf_counter()
    print(f"Target: {args.url}")
    print(f"Plan: {args.requests} sequential GET requests; interval={args.interval:.2f}s; timeout={args.timeout:.1f}s")
    print("Every request will be logged. Stop with Ctrl+C.\n", flush=True)

    async with aiohttp.ClientSession(timeout=timeout, headers=headers) as session:
        for number in range(1, args.requests + 1):
            request_started = time.perf_counter()
            timestamp = time.strftime("%H:%M:%S")
            print(f"[{timestamp}] -> REQUEST {number}/{args.requests} GET {args.url}", flush=True)

            try:
                async with session.get(args.url, allow_redirects=False) as response:
                    body = await response.read()
                    elapsed_ms = (time.perf_counter() - request_started) * 1000
                    result = {
                        "number": number,
                        "status": response.status,
                        "latency_ms": round(elapsed_ms, 2),
                        "bytes": len(body),
                        "ok": 200 <= response.status < 400,
                    }
                    results.append(result)
                    print(
                        f"[{time.strftime('%H:%M:%S')}] <- RESPONSE {number}/{args.requests} "
                        f"status={response.status} latency={elapsed_ms:.2f}ms bytes={len(body)}",
                        flush=True,
                    )
            except (aiohttp.ClientError, asyncio.TimeoutError) as error:
                elapsed_ms = (time.perf_counter() - request_started) * 1000
                results.append({"number": number, "status": None, "latency_ms": round(elapsed_ms, 2), "bytes": 0, "ok": False})
                print(
                    f"[{time.strftime('%H:%M:%S')}] !! REQUEST {number}/{args.requests} "
                    f"failed after {elapsed_ms:.2f}ms: {type(error).__name__}: {error}",
                    flush=True,
                )

            if number < args.requests:
                await asyncio.sleep(args.interval)

    total_seconds = time.perf_counter() - started
    latencies = sorted(item["latency_ms"] for item in results)
    successful = sum(1 for item in results if item["ok"])
    failed = len(results) - successful
    average = sum(latencies) / len(latencies) if latencies else 0
    p95_index = max(0, min(len(latencies) - 1, int(0.95 * len(latencies) + 0.999) - 1)) if latencies else 0

    print("\n========== TEST SUMMARY ==========")
    print(f"Requests: {len(results)}")
    print(f"Successful: {successful}")
    print(f"Failed/non-2xx/3xx: {failed}")
    print(f"Average latency: {average:.2f} ms")
    if latencies:
        print(f"P95 latency: {latencies[p95_index]:.2f} ms")
    print(f"Total elapsed: {total_seconds:.2f} s")
    print("==================================")
    print("Note: this low-rate check is not a capacity benchmark. Use a staging environment and an agreed test plan for higher-load testing.")


def main():
    args = parse_args()
    try:
        validate(args)
        asyncio.run(run(args))
    except (ValueError, KeyboardInterrupt) as error:
        if isinstance(error, KeyboardInterrupt):
            print("\nStopped by user.", file=sys.stderr)
            return 130
        print(f"Configuration error: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
