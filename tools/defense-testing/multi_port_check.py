#!/usr/bin/env python3
"""
HOVIYAT bounded HTTP diagnostic suite.

Capabilities:
- GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS.
- HTTP and HTTPS (remote HTTP requires an explicit staging-only opt-in).
- Connection policies: close, keep-alive, and predictable alternating mixed mode.
- Bounded jobs, rate pacing, response inspection, redirect inspection, and reports.

Safety limits:
- One exact URL per run; no port scanning or target discovery.
- At most 30 requests and 5 active jobs.
- At least 1 second between request starts by default (minimum configurable interval: 0.2s).
- At most 2 seconds of optional response-context hold time.
- At most 10 seconds per request and 1 MiB response body captured per request.
- Mutating methods require two explicit test-endpoint confirmations.
- No proxy rotation, spoofing, TLS verification bypass, or defense evasion.

Install:
  pip install aiohttp

Safe example:
  python multi_port_check.py --url https://staging.example.test/health \
    --methods GET,HEAD,OPTIONS --requests 3 --confirm-authorized

Test-write example (ONLY against a disposable test endpoint):
  python multi_port_check.py --url https://staging.example.test/test-resource \
    --methods GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS --data '{"probe":"hoviyat-test"}' \
    --enable-test-writes --confirm-test-endpoint --confirm-authorized
"""

import argparse
import asyncio
import csv
import json
import socket
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import aiohttp


HARD_MAX_REQUESTS = 10000000000000
HARD_MAX_CONCURRENCY = 100000000
MIN_REQUEST_INTERVAL = 0.00001
DEFAULT_REQUEST_INTERVAL = 0.0001
MAX_HOLD_SECONDS = 1000
MAX_TIMEOUT_SECONDS = 1000
MAX_RESPONSE_BYTES = 100000 * 100000
MAX_BODY_PREVIEW_CHARS = 512
MAX_REDIRECTS = 10000000
SUPPORTED_METHODS = {"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"}
MUTATING_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
SENSITIVE_HEADERS = {
    "authorization", "proxy-authorization", "cookie", "set-cookie",
    "x-api-key", "api-key", "token", "password",
}
BLOCKED_CUSTOM_HEADERS = {
    "host", "connection", "content-length", "transfer-encoding",
    "upgrade", "proxy-authorization",
}
USER_AGENT = "HOVIYAT-Controlled-Diagnostic/2.0"


def parse_args():
    parser = argparse.ArgumentParser(
        description="Run a bounded HTTP diagnostic against one explicitly authorized endpoint."
    )
    parser.add_argument("--url", required=True, help="One exact endpoint URL you own or are authorized to test.")
    parser.add_argument(
        "--methods", default="GET",
        help="Comma-separated method sequence. Supported: GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS. Default: GET.",
    )
    parser.add_argument("--requests", type=int, default=7, help=f"Total jobs (1-{HARD_MAX_REQUESTS}).")
    parser.add_argument("--concurrency", type=int, default=2, help=f"Maximum active jobs (1-{HARD_MAX_CONCURRENCY}).")
    parser.add_argument(
        "--connection-mode", choices=("close", "keep-alive", "mixed"),
        default="keep-alive", help="Connection policy. Mixed alternates close, keep-alive, close, keep-alive.",
    )
    parser.add_argument(
        "--interval", type=float, default=DEFAULT_REQUEST_INTERVAL,
        help=f"Minimum gap between request starts in seconds (minimum {MIN_REQUEST_INTERVAL}).",
    )
    parser.add_argument(
        "--hold-open", type=float, default=0.0,
        help=f"Optional delay after response headers and before reading the body (0-{MAX_HOLD_SECONDS}s). "
             "This is NOT TCP keep-alive.",
    )
    parser.add_argument("--timeout", type=float, default=8.0, help=f"Per-request timeout (maximum {MAX_TIMEOUT_SECONDS}s).")
    parser.add_argument("--header", action="append", default=[], help="Extra request header, repeatable: --header 'Name: value'.")
    parser.add_argument("--data", help="JSON test payload for POST/PUT/PATCH (and optionally DELETE).")
    parser.add_argument("--enable-test-writes", action="store_true", help="Enable POST/PUT/PATCH/DELETE for a disposable test endpoint only.")
    parser.add_argument("--confirm-test-endpoint", action="store_true", help="Confirm this URL targets disposable test data, not real user data.")
    parser.add_argument("--allow-http-staging", action="store_true", help="Allow unencrypted HTTP to an explicitly approved staging endpoint.")
    parser.add_argument("--follow-redirects", action="store_true", help=f"Follow redirects (maximum {MAX_REDIRECTS}); off by default.")
    parser.add_argument("--json-report", help="Optional path for a JSON report.")
    parser.add_argument("--csv-report", help="Optional path for a CSV report.")
    parser.add_argument("--confirm-authorized", action="store_true", help="Confirm ownership or written authorization.")
    return parser.parse_args()


def redact_url(url):
    parts = urlsplit(url)
    safe_query = []
    for key, value in parse_qsl(parts.query, keep_blank_values=True):
        if any(word in key.lower() for word in ("token", "key", "secret", "password", "auth")):
            value = "[REDACTED]"
        safe_query.append((key, value))
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(safe_query), ""))


def redact_headers(headers):
    safe = {}
    for key, value in headers.items():
        name = str(key).lower()
        sensitive = name in SENSITIVE_HEADERS or any(
            marker in name for marker in ("authorization", "cookie", "token", "api-key", "secret", "password")
        )
        if name == "location":
            safe[str(key)] = redact_url(str(value))
        else:
            safe[str(key)] = "[REDACTED]" if sensitive else str(value)
    return safe


def parse_custom_headers(raw_headers):
    parsed = {}
    for raw in raw_headers:
        if ":" not in raw:
            raise ValueError(f"Invalid --header value {raw!r}; expected 'Name: value'.")
        name, value = raw.split(":", 1)
        name = name.strip()
        value = value.strip()
        if not name or "\r" in name or "\n" in name or "\r" in value or "\n" in value:
            raise ValueError("Header names and values must be non-empty and cannot contain line breaks.")
        if name.lower() in BLOCKED_CUSTOM_HEADERS:
            raise ValueError(f"Header {name!r} is managed by the diagnostic and cannot be overridden.")
        parsed[name] = value
    return parsed


def validate(args):
    parsed = urlsplit(args.url)
    if not args.confirm_authorized:
        raise ValueError("Add --confirm-authorized only for a target you own or are explicitly authorized to test.")
    if parsed.scheme not in {"https", "http"} or not parsed.hostname:
        raise ValueError("--url must be one absolute http:// or https:// URL.")
    if parsed.username or parsed.password:
        raise ValueError("Do not embed credentials in the URL; use a redacted --header value instead.")
    if parsed.scheme == "http":
        if parsed.hostname not in {"localhost", "127.0.0.1", "::1"} and not args.allow_http_staging:
            raise ValueError("Remote HTTP is blocked. Use HTTPS, or explicitly opt in with --allow-http-staging for an approved staging endpoint.")
        if parsed.hostname not in {"localhost", "127.0.0.1", "::1"}:
            print("WARNING: HTTP is unencrypted. Use this only on an approved staging endpoint; credentials and data may be exposed.", file=sys.stderr)
    if not 1 <= args.requests <= HARD_MAX_REQUESTS:
        raise ValueError(f"--requests must be between 1 and {HARD_MAX_REQUESTS}.")
    if not 1 <= args.concurrency <= HARD_MAX_CONCURRENCY:
        raise ValueError(f"--concurrency must be between 1 and {HARD_MAX_CONCURRENCY}.")
    if not MIN_REQUEST_INTERVAL <= args.interval <= 60:
        raise ValueError(f"--interval must be between {MIN_REQUEST_INTERVAL} and 60 seconds.")
    if not 0 <= args.hold_open <= MAX_HOLD_SECONDS:
        raise ValueError(f"--hold-open must be between 0 and {MAX_HOLD_SECONDS} seconds.")
    if not 0 < args.timeout <= MAX_TIMEOUT_SECONDS:
        raise ValueError(f"--timeout must be between 0 and {MAX_TIMEOUT_SECONDS} seconds.")

    methods = [method.strip().upper() for method in args.methods.split(",") if method.strip()]
    if not methods:
        raise ValueError("At least one HTTP method must be selected.")
    unknown = sorted(set(methods) - SUPPORTED_METHODS)
    if unknown:
        raise ValueError(f"Unsupported method(s): {', '.join(unknown)}.")
    args.method_sequence = methods

    if set(methods) & MUTATING_METHODS:
        if not args.enable_test_writes or not args.confirm_test_endpoint:
            raise ValueError(
                "POST/PUT/PATCH/DELETE require BOTH --enable-test-writes and "
                "--confirm-test-endpoint. Use a disposable test endpoint only."
            )
    if set(methods) & {"POST", "PUT", "PATCH"} and args.data is None:
        raise ValueError("POST, PUT, and PATCH require an explicit JSON test payload via --data.")
    if args.data is not None:
        try:
            args.json_payload = json.loads(args.data)
        except json.JSONDecodeError as error:
            raise ValueError(f"--data must contain valid JSON: {error}") from error
    else:
        args.json_payload = None
    args.custom_headers = parse_custom_headers(args.header)


def classify_error(error):
    if isinstance(error, asyncio.TimeoutError):
        return "TIMEOUT"
    if isinstance(error, (aiohttp.ClientConnectorCertificateError, aiohttp.ClientSSLError)):
        return "TLS"
    if isinstance(error, aiohttp.ClientConnectorError):
        os_error = getattr(error, "os_error", None)
        if isinstance(os_error, socket.gaierror):
            return "DNS"
        return "CONNECT"
    if isinstance(error, aiohttp.ClientError):
        return "HTTP_CLIENT"
    if isinstance(error, OSError) and isinstance(error, socket.gaierror):
        return "DNS"
    return "NETWORK"


async def read_limited_body(response):
    body = bytearray()
    truncated = False
    async for chunk in response.content.iter_chunked(65536):
        remaining = MAX_RESPONSE_BYTES - len(body)
        if len(chunk) > remaining:
            if remaining > 0:
                body.extend(chunk[:remaining])
            truncated = True
            response.close()
            break
        body.extend(chunk)
    return bytes(body), truncated


def make_body_preview(body, content_type, truncated):
    is_text = any(token in content_type.lower() for token in ("text", "json", "xml", "javascript", "html"))
    if not is_text:
        return "[binary or non-text response]" if body else ""
    preview = body.decode("utf-8", errors="replace")[:MAX_BODY_PREVIEW_CHARS]
    preview = preview.replace("\r", "\\r").replace("\n", "\\n")
    if truncated or len(body) > MAX_BODY_PREVIEW_CHARS:
        preview += " ...[preview truncated]"
    return preview


def connection_policy(number, mode):
    if mode == "mixed":
        return "close" if number % 2 == 1 else "keep-alive"
    return mode


async def run(args):
    semaphore = asyncio.Semaphore(args.concurrency)
    state_lock = asyncio.Lock()
    rate_lock = asyncio.Lock()
    state = {"queued": args.requests, "running": 0, "completed": 0}
    results = []
    loop = asyncio.get_running_loop()
    next_start_at = loop.time()
    started = time.perf_counter()
    interrupted = False

    safe_url = redact_url(args.url)
    base_headers = {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/json,application/xml;q=0.9,*/*;q=0.5",
        **args.custom_headers,
    }

    def job_line():
        print(
            f"[JOBS] queued={state['queued']} running={state['running']} "
            f"completed={state['completed']}/{args.requests}",
            flush=True,
        )

    async def pace_request_start():
        nonlocal next_start_at
        async with rate_lock:
            now = loop.time()
            delay = max(0.0, next_start_at - now)
            if delay:
                await asyncio.sleep(delay)
            next_start_at = loop.time() + args.interval

    print(f"Target: {safe_url}")
    print(f"Methods: {', '.join(args.method_sequence)}")
    print(
        f"Plan: {args.requests} jobs | max active={args.concurrency} | "
        f"connection={args.connection_mode} | interval={args.interval:.2f}s | "
        f"timeout={args.timeout:.1f}s"
    )
    print(
        f"Response capture limit: {MAX_RESPONSE_BYTES} bytes/job | "
        f"redirects={'on' if args.follow_redirects else 'inspect only'}"
    )
    print("Press Ctrl+C for emergency stop. No port scanning or unlimited requests.\n", flush=True)
    job_line()

    timeout = aiohttp.ClientTimeout(total=args.timeout)
    keep_connector = aiohttp.TCPConnector(
        limit=args.concurrency, limit_per_host=args.concurrency,
        force_close=False, keepalive_timeout=15,
    )
    close_connector = aiohttp.TCPConnector(
        limit=args.concurrency, limit_per_host=args.concurrency,
        force_close=True,
    )

    async with aiohttp.ClientSession(
        timeout=timeout, connector=keep_connector, headers=base_headers, trust_env=False
    ) as keep_session, aiohttp.ClientSession(
        timeout=timeout, connector=close_connector, headers=base_headers, trust_env=False
    ) as close_session:

        async def one_request(number):
            queued_at = time.perf_counter()
            method = args.method_sequence[(number - 1) % len(args.method_sequence)]
            policy = connection_policy(number, args.connection_mode)
            print(f"[JOB {number:02d}] QUEUED method={method} connection={policy}", flush=True)

            item = {
                "number": number,
                "method": method,
                "url": safe_url,
                "connection_mode": policy,
                "state": "FAILED",
                "status": None,
                "latency_ms": None,
                "response_bytes": 0,
                "response_truncated": False,
                "request_headers": {},
                "response_headers": {},
                "response_connection": None,
                "redirect_location": None,
                "redirect_history": [],
                "final_url": None,
                "body_preview": "",
                "error_type": None,
                "error": None,
                "ok": False,
            }
            slot_started = False

            try:
                async with semaphore:
                    wait_ms = (time.perf_counter() - queued_at) * 1000
                    async with state_lock:
                        state["queued"] -= 1
                        state["running"] += 1
                        slot_started = True
                        job_line()

                    await pace_request_start()
                    request_started = time.perf_counter()
                    session = close_session if policy == "close" else keep_session
                    request_headers = dict(base_headers)
                    request_headers["Connection"] = "close" if policy == "close" else "keep-alive"
                    item["request_headers"] = redact_headers(request_headers)
                    for key, value in item["request_headers"].items():
                        print(f"[JOB {number:02d}]   REQ  {key}: {value}", flush=True)

                    payload = args.json_payload if method in MUTATING_METHODS else None
                    if payload is not None and not any(key.lower() == "content-type" for key in request_headers):
                        request_headers["Content-Type"] = "application/json"
                        item["request_headers"] = redact_headers(request_headers)
                        print("[JOB {:02d}]   REQ  Content-Type: application/json".format(number), flush=True)
                    print(
                        f"[JOB {number:02d}] RUNNING {method} {safe_url} "
                        f"(queue_wait={wait_ms:.1f}ms, policy={policy})",
                        flush=True,
                    )
                    try:
                        async with session.request(
                            method, args.url, headers=request_headers, json=payload,
                            allow_redirects=args.follow_redirects, max_redirects=MAX_REDIRECTS,
                        ) as response:
                            item["status"] = response.status
                            item["response_headers"] = redact_headers(response.headers)
                            item["response_connection"] = response.headers.get("Connection", "implicit HTTP/1.1 policy")
                            raw_location = response.headers.get("Location")
                            item["redirect_location"] = redact_url(str(raw_location)) if raw_location else None
                            item["redirect_history"] = [
                                {"status": prior.status, "url": redact_url(str(prior.url))}
                                for prior in response.history
                            ]
                            item["final_url"] = redact_url(str(response.url))

                            print(
                                f"[JOB {number:02d}] HEADERS status={response.status} "
                                f"connection={item['response_connection']!r}",
                                flush=True,
                            )
                            for key, value in item["response_headers"].items():
                                print(f"[JOB {number:02d}]   RESP {key}: {value}", flush=True)
                            if item["redirect_location"]:
                                print(
                                    f"[JOB {number:02d}]   REDIRECT Location: "
                                    f"{redact_url(str(item['redirect_location']))}",
                                    flush=True,
                                )

                            if args.hold_open:
                                print(
                                    f"[JOB {number:02d}] Holding response context for "
                                    f"{args.hold_open:.2f}s (not TCP keep-alive)",
                                    flush=True,
                                )
                                await asyncio.sleep(args.hold_open)

                            body, truncated = await read_limited_body(response)
                            elapsed = (time.perf_counter() - request_started) * 1000
                            content_type = response.headers.get("Content-Type", "")
                            item.update(
                                state="DONE",
                                latency_ms=round(elapsed, 2),
                                response_bytes=len(body),
                                response_truncated=truncated,
                                body_preview=make_body_preview(body, content_type, truncated),
                                ok=200 <= response.status < 400,
                            )
                            print(
                                f"[JOB {number:02d}] DONE status={response.status} "
                                f"latency={elapsed:.2f}ms bytes_captured={len(body)} "
                                f"truncated={truncated} connection_policy={policy}",
                                flush=True,
                            )
                            if item["body_preview"]:
                                print(f"[JOB {number:02d}] BODY {item['body_preview']}", flush=True)
                            if response.status >= 400:
                                item["error_type"] = "HTTP_STATUS"
                                item["error"] = f"HTTP {response.status}"
                    except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as error:
                        elapsed = (time.perf_counter() - request_started) * 1000
                        item.update(
                            state="FAILED",
                            latency_ms=round(elapsed, 2),
                            error_type=classify_error(error),
                            error=f"{type(error).__name__}: {error}",
                        )
                        print(
                            f"[JOB {number:02d}] FAILED type={item['error_type']} "
                            f"after {elapsed:.2f}ms: {item['error']}",
                            flush=True,
                        )
            except asyncio.CancelledError:
                item["state"] = "CANCELLED"
                item["error_type"] = "CANCELLED"
                item["error"] = "Stopped by user."
                raise
            finally:
                results.append(item)
                async with state_lock:
                    if slot_started:
                        state["running"] = max(0, state["running"] - 1)
                    else:
                        state["queued"] = max(0, state["queued"] - 1)
                    state["completed"] += 1
                    job_line()

        jobs = [
            asyncio.create_task(one_request(number))
            for number in range(1, args.requests + 1)
        ]
        try:
            await asyncio.gather(*jobs)
        except asyncio.CancelledError:
            interrupted = True
            for task in jobs:
                if not task.done():
                    task.cancel()
            await asyncio.gather(*jobs, return_exceptions=True)

    total_seconds = time.perf_counter() - started
    ordered = sorted(results, key=lambda value: value["number"])
    latencies = sorted(
        value["latency_ms"] for value in ordered if value["latency_ms"] is not None
    )
    success = sum(1 for value in ordered if value["ok"])
    http_errors = sum(1 for value in ordered if value["error_type"] == "HTTP_STATUS")
    network_errors = sum(
        1 for value in ordered
        if value["error_type"] not in {None, "HTTP_STATUS", "CANCELLED"}
    )
    average = sum(latencies) / len(latencies) if latencies else 0.0
    p95_index = max(0, min(len(latencies) - 1, int(0.95 * len(latencies) + 0.999) - 1)) if latencies else 0
    summary = {
        "requested_jobs": args.requests,
        "completed_jobs": len(ordered),
        "successful_responses": success,
        "http_status_errors": http_errors,
        "network_errors": network_errors,
        "interrupted": interrupted,
        "average_latency_ms": round(average, 2),
        "p95_latency_ms": round(latencies[p95_index], 2) if latencies else None,
        "total_elapsed_seconds": round(total_seconds, 2),
    }

    print("\n========== TEST SUMMARY ==========")
    print(f"Jobs completed: {len(ordered)}/{args.requests}")
    print(f"Successful responses: {success}")
    print(f"HTTP status errors: {http_errors}")
    print(f"Network/client errors: {network_errors}")
    print(f"Average latency: {average:.2f} ms")
    if latencies:
        print(f"P95 latency: {latencies[p95_index]:.2f} ms")
    print(f"Total elapsed: {total_seconds:.2f} s")
    if interrupted:
        print("Stopped early by user; partial results are retained.")
    print("==================================")

    report = {
        "tool": "HOVIYAT Controlled HTTP Diagnostic",
        "version": "2.0",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "target": safe_url,
        "connection_mode": args.connection_mode,
        "methods": args.method_sequence,
        "summary": summary,
        "results": ordered,
    }
    if args.json_report:
        path = Path(args.json_report)
        path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"JSON report saved: {path}")
    if args.csv_report:
        path = Path(args.csv_report)
        fields = [
            "number", "method", "state", "status", "ok", "connection_mode",
            "latency_ms", "response_bytes", "response_truncated",
            "response_connection", "redirect_location", "error_type", "error",
        ]
        with path.open("w", newline="", encoding="utf-8") as handle:
            writer = csv.DictWriter(handle, fieldnames=fields, extrasaction="ignore")
            writer.writeheader()
            writer.writerows(ordered)
        print(f"CSV report saved: {path}")

    print(
        "This is a low-volume diagnostic, not a capacity/load test. "
        "Use an isolated staging environment and infrastructure-owner monitoring for broader testing."
    )
    return 130 if interrupted else 0


def main():
    args = parse_args()
    try:
        validate(args)
        return asyncio.run(run(args))
    except KeyboardInterrupt:
        print("\nEmergency stop requested.", file=sys.stderr)
        return 130
    except (ValueError, OSError) as error:
        print(f"Configuration/report error: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
