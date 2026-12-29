#!/usr/bin/env python3
"""
HOVIYAT controlled concurrent HTTP diagnostic.

Safety limits:
- One explicitly supplied HTTPS URL.
- At most 30 requests per run.
- At most 5 active requests at once.
- At most 2 seconds holding each response open before consuming its body.
- No port scanning, spoofing, proxy rotation, or defense bypass.

Install:
  pip install aiohttp

Example:
  python multi_port_check.py --url https://YOUR-HOVIYAT-DOMAIN/health --confirm-authorized
  python multi_port_check.py --url https://YOUR-HOVIYAT-DOMAIN/ --requests 20 --concurrency 4 --hold-open 1.5 --confirm-authorized
"""

import argparse
import asyncio
import sys
import time
from urllib.parse import urlparse

import aiohttp

HARD_MAX_REQUESTS = 30
HARD_MAX_CONCURRENCY = 5
MAX_HOLD_SECONDS = 2.0
MAX_TIMEOUT_SECONDS = 10.0
USER_AGENT = "HOVIYAT-Controlled-Test/1.1 (authorized diagnostic)"


def parse_args():
    parser = argparse.ArgumentParser(
        description="Run a bounded concurrent HTTP diagnostic against one authorized endpoint."
    )
    parser.add_argument("--url", required=True, help="Exact endpoint URL you own or are authorized to test.")
    parser.add_argument("--requests", type=int, default=10, help=f"Total requests (1-{HARD_MAX_REQUESTS}).")
    parser.add_argument("--concurrency", type=int, default=3, help=f"Maximum active jobs (1-{HARD_MAX_CONCURRENCY}).")
    parser.add_argument("--hold-open", type=float, default=0.5, help=f"Seconds to keep each response context open before reading its body (0-{MAX_HOLD_SECONDS}).")
    parser.add_argument("--timeout", type=float, default=8.0, help=f"Per-request timeout (maximum {MAX_TIMEOUT_SECONDS}s).")
    parser.add_argument("--confirm-authorized", action="store_true", help="Confirm ownership or written authorization.")
    return parser.parse_args()


def validate(args):
    parsed = urlparse(args.url)
    if not args.confirm_authorized:
        raise ValueError("Add --confirm-authorized only for a target you own or are authorized to test.")
    if parsed.scheme != "https" and not (
        parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    ):
        raise ValueError("Use HTTPS. Plain HTTP is permitted only for localhost.")
    if not parsed.hostname:
        raise ValueError("The URL must include a valid hostname.")
    if not 1 <= args.requests <= HARD_MAX_REQUESTS:
        raise ValueError(f"--requests must be between 1 and {HARD_MAX_REQUESTS}.")
    if not 1 <= args.concurrency <= HARD_MAX_CONCURRENCY:
        raise ValueError(f"--concurrency must be between 1 and {HARD_MAX_CONCURRENCY}.")
    if not 0 <= args.hold_open <= MAX_HOLD_SECONDS:
        raise ValueError(f"--hold-open must be between 0 and {MAX_HOLD_SECONDS} seconds.")
    if not 0 < args.timeout <= MAX_TIMEOUT_SECONDS:
        raise ValueError(f"--timeout must be between 0 and {MAX_TIMEOUT_SECONDS} seconds.")


async def run(args):
    semaphore = asyncio.Semaphore(args.concurrency)
    timeout = aiohttp.ClientTimeout(total=args.timeout)
    connector = aiohttp.TCPConnector(limit=args.concurrency, limit_per_host=args.concurrency)
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/json;q=0.9,*/*;q=0.8",
    }
    results = []
    state = {"queued": args.requests, "running": 0, "completed": 0}
    state_lock = asyncio.Lock()
    started = time.perf_counter()

    def job_line():
        print(
            f"[JOBS] queued={state['queued']} running={state['running']} "
            f"completed={state['completed']}/{args.requests}",
            flush=True,
        )

    print(f"Target: {args.url}")
    print(
        f"Plan: {args.requests} requests | max simultaneous={args.concurrency} "
        f"| response hold-open={args.hold_open:.2f}s | timeout={args.timeout:.1f}s"
    )
    print("Jobs are bounded and individually logged. Press Ctrl+C to stop.\n", flush=True)
    job_line()

    async with aiohttp.ClientSession(
        timeout=timeout, connector=connector, headers=headers
    ) as session:

        async def one_request(number):
            queued_at = time.perf_counter()
            print(f"[JOB {number:02d}] QUEUED", flush=True)

            async with semaphore:
                wait_ms = (time.perf_counter() - queued_at) * 1000
                async with state_lock:
                    state["queued"] -= 1
                    state["running"] += 1
                    job_line()

                request_started = time.perf_counter()
                print(
                    f"[JOB {number:02d}] RUNNING -> GET {args.url} "
                    f"(queue_wait={wait_ms:.1f}ms)",
                    flush=True,
                )
                item = {
                    "number": number,
                    "status": None,
                    "latency_ms": 0.0,
                    "bytes": 0,
                    "ok": False,
                }

                try:
                    async with session.get(args.url, allow_redirects=False) as response:
                        print(
                            f"[JOB {number:02d}] HEADERS status={response.status}; "
                            f"holding response context for {args.hold_open:.2f}s",
                            flush=True,
                        )
                        if args.hold_open:
                            await asyncio.sleep(args.hold_open)
                        body = await response.read()
                        elapsed = (time.perf_counter() - request_started) * 1000
                        item.update(
                            status=response.status,
                            latency_ms=round(elapsed, 2),
                            bytes=len(body),
                            ok=200 <= response.status < 400,
                        )
                        print(
                            f"[JOB {number:02d}] DONE status={response.status} "
                            f"latency={elapsed:.2f}ms bytes={len(body)}",
                            flush=True,
                        )
                except (aiohttp.ClientError, asyncio.TimeoutError) as error:
                    elapsed = (time.perf_counter() - request_started) * 1000
                    item.update(latency_ms=round(elapsed, 2))
                    print(
                        f"[JOB {number:02d}] FAILED after {elapsed:.2f}ms: "
                        f"{type(error).__name__}: {error}",
                        flush=True,
                    )
                finally:
                    results.append(item)
                    async with state_lock:
                        state["running"] -= 1
                        state["completed"] += 1
                        job_line()

        jobs = [asyncio.create_task(one_request(i)) for i in range(1, args.requests + 1)]
        try:
            await asyncio.gather(*jobs)
        except asyncio.CancelledError:
            for task in jobs:
                task.cancel()
            await asyncio.gather(*jobs, return_exceptions=True)
            raise

    total_seconds = time.perf_counter() - started
    latencies = sorted(x["latency_ms"] for x in results)
    success = sum(1 for x in results if x["ok"])
    failed = len(results) - success
    average = sum(latencies) / len(latencies) if latencies else 0
    p95_index = max(0, min(len(latencies) - 1, int(0.95 * len(latencies) + 0.999) - 1)) if latencies else 0

    print("\n========== TEST SUMMARY ==========")
    print(f"Jobs completed: {len(results)}/{args.requests}")
    print(f"Successful responses: {success}")
    print(f"Failed/non-2xx/3xx: {failed}")
    print(f"Average latency: {average:.2f} ms")
    if latencies:
        print(f"P95 latency: {latencies[p95_index]:.2f} ms")
    print(f"Total elapsed: {total_seconds:.2f} s")
    print("==================================")
    print("This bounded diagnostic is not a full capacity benchmark. For higher load, use an isolated staging environment with infrastructure-owner approval and monitoring.")


def main():
    args = parse_args()
    try:
        validate(args)
        asyncio.run(run(args))
    except KeyboardInterrupt:
        print("\nStopped by user.", file=sys.stderr)
        return 130
    except ValueError as error:
        print(f"Configuration error: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
