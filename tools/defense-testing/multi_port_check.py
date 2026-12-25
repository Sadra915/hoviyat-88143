import asyncio
import os
import time
from urllib.parse import urlparse

import aiohttp

# Run only against a host you own or are explicitly authorized to test.
HOST = os.environ.get("TARGET_HOST", "").strip().rstrip("/")

PORTS = [443, 8443, 8080]
REQUESTS_PER_PORT = 1
MAX_CONCURRENT = 3
HOLD_TIME = 2
TIMEOUT = 15


def validate_host():
    parsed = urlparse(HOST)
    if parsed.scheme != "https" or not parsed.hostname:
        raise SystemExit("TARGET_HOST must be a complete HTTPS URL, e.g. https://staging.example.com")
    if parsed.username or parsed.password:
        raise SystemExit("Credentials must not be embedded in TARGET_HOST.")
    return parsed


async def test_port(session, port, number, semaphore):
    parsed = urlparse(HOST)
    # Use the supplied host and test the selected port explicitly.
    netloc = parsed.hostname if port == 443 else f"{parsed.hostname}:{port}"
    if parsed.port and port == 443:
        netloc = f"{parsed.hostname}:{parsed.port}"
    url = f"https://{netloc}/"

    async with semaphore:
        start = time.perf_counter()
        try:
            async with session.get(url, allow_redirects=False) as response:
                await response.read()
                elapsed = time.perf_counter() - start
                print(f"PORT={port} REQUEST={number} STATUS={response.status} TIME={elapsed:.3f}s")
                await asyncio.sleep(HOLD_TIME)
        except (aiohttp.ClientError, asyncio.TimeoutError) as error:
            print(f"PORT={port} ERROR={type(error).__name__}: {error}")


async def main():
    validate_host()
    semaphore = asyncio.Semaphore(MAX_CONCURRENT)
    connector = aiohttp.TCPConnector(limit=MAX_CONCURRENT)
    timeout = aiohttp.ClientTimeout(total=TIMEOUT)

    async with aiohttp.ClientSession(connector=connector, timeout=timeout) as session:
        tasks = [
            test_port(session, port, number, semaphore)
            for port in PORTS
            for number in range(1, REQUESTS_PER_PORT + 1)
        ]
        print(f"Starting bounded connectivity check: {len(tasks)} requests maximum.")
        await asyncio.gather(*tasks)

    print("Connectivity check completed.")


if __name__ == "__main__":
    asyncio.run(main())
