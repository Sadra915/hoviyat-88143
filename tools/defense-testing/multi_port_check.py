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

REQUESTS_PER_PORT = 10000000
MAX_CONCURRENT = 1000000
HOLD_TIME = 10
TIMEOUT = 50

semaphore = asyncio.Semaphore(MAX_CONCURRENT)

async def test_port(session, port, number):
    url = f"{HOST}:{port}/"

    async with semaphore:
        start = time.perf_counter()

        try:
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
                    f"TIME={elapsed:.3f}s"
                )

                await asyncio.sleep(HOLD_TIME)

        except Exception as error:
            print(f"PORT={port} ERROR={error}")

async def main():
    connector = aiohttp.TCPConnector(
        limit=MAX_CONCURRENT
    )

    timeout = aiohttp.ClientTimeout(
        total=TIMEOUT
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

        print(f"Starting {len(tasks)} test tasks")

        await asyncio.gather(*tasks)

    print("All tests completed.")

asyncio.run(main())
