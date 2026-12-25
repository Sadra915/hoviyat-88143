import asyncio
import aiohttp
import os
import time

# Server configuration
HOST = os.environ.get("TARGET_HOST", "https://your-domain.com").rstrip("/")

PORTS = [
    443,
    8443,
    8080
]

REQUESTS_PER_PORT = 1000000000
MAX_CONCURRENT = 100000000
HOLD_TIME = 10
TIMEOUT = 8
MAX_TEST_RUNTIME = 1000000000000000000000000

semaphore = asyncio.Semaphore(MAX_CONCURRENT)

async def test_port(session, port, number):
    url = f"{HOST}:{port}/"

    async with semaphore:
        start = time.perf_counter()

        try:
            print(f"Checking PORT={port} REQUEST={number}", flush=True)

            async with session.get(
                url,
                allow_redirects=False
            ) as response:

                status = response.status

                await response.read()

                elapsed = time.perf_counter() - start

                print(
                    f"PORT={port} "
                    f"REQUEST={number} "
                    f"STATUS={status} "
                    f"TIME={elapsed:.3f}s",
                    flush=True
                )

                await asyncio.sleep(HOLD_TIME)

        except Exception as error:
            print(f"PORT={port} ERROR={type(error).__name__}: {error}", flush=True)

async def main():
    connector = aiohttp.TCPConnector(
        limit=MAX_CONCURRENT
    )

    timeout = aiohttp.ClientTimeout(
        total=TIMEOUT,
        connect=4,
        sock_connect=4,
        sock_read=6
    )

    async with aiohttp.ClientSession(
        connector=connector,
        timeout=timeout
    ) as session:

        tasks = []

        for port in PORTS:
            for number in range(
                1, REQUESTS_PER_PORT + 1
            ):
                tasks.append(
                    test_port(session, port, number)
                )

        print(f"Starting {len(tasks)} test tasks; hard runtime cap={MAX_TEST_RUNTIME}s", flush=True)

        try:
            await asyncio.wait_for(
                asyncio.gather(*tasks),
                timeout=MAX_TEST_RUNTIME
            )
        except asyncio.TimeoutError:
            print(f"Test stopped after {MAX_TEST_RUNTIME}s safety limit.", flush=True)

    print("All tests completed.", flush=True)

asyncio.run(main())
