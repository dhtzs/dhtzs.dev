function jsonResponse(data, status = 200, headers = {}) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json",
            ...headers
        }
    });
}

async function fetchHackerOneReports(apiKey) {
    const response = await fetch("https://api.hackerone.com/v1/hackers/me/reports?filter[state][]=resolved&sort=-created_at&page[size]=5", {
        method: "GET",
        headers: {
            "User-Agent": "CloudflareWorker/1.0",
            "Authorization": "Basic " + btoa(`dhtzs:${apiKey}`),
            "Accept": "application/json"
        }
    });

    if (!response.ok) {
        throw new Error(`Upstream API responded with ${response.status} ${response.statusText}`);
    }

    const payload = await response.json();
    if (!Array.isArray(payload?.data)) {
        return [];
    }

    return payload.data.map(report =>
        Object.fromEntries(
            Object.entries({
                closed_at: report.attributes?.closed_at,
                created_at: report.attributes?.created_at,
                rating: report.relationships?.severity?.data?.attributes?.rating,
                weakness: report.relationships?.weakness?.data?.attributes?.name
            }).filter(([, value]) => value != null)
        )
    );
}

export async function onRequest(context) {
    if (context.request.method !== "GET") {
        return jsonResponse({ error: "Method Not Allowed" }, 405, { "Allow": "GET" });
    }

    const url = new URL(context.request.url);
    const type = url.searchParams.get("type")?.trim().toLowerCase() ?? "";
    if (type !== "reports") {
        return jsonResponse({ error: "Invalid or missing type parameter" }, 400);
    }

    const cacheUrl = new URL(url.pathname, url.origin);
    cacheUrl.searchParams.set("type", type);

    const cache = typeof caches !== "undefined" ? caches.default : null;
    const cacheKey = new Request(cacheUrl.toString(), { method: "GET" });

    if (cache) {
        const cachedResponse = await cache.match(cacheKey);
        if (cachedResponse) {
            return cachedResponse;
        }
    }

    if (!context.env?.HACKERONE_API_KEY) {
        console.error("Missing HACKERONE_API_KEY environment variable");
        return jsonResponse({ error: "Server configuration error" }, 500);
    }

    try {
        const reports = await fetchHackerOneReports(context.env.HACKERONE_API_KEY);
        const response = jsonResponse(reports, 200, { "Cache-Control": "public, max-age=86400" });

        if (cache) {
            const cacheWrite = cache.put(cacheKey, response.clone());
            if (typeof context.waitUntil === "function") {
                context.waitUntil(cacheWrite);
            } else {
                await cacheWrite;
            }
        }

        return response;
    } catch (e) {
        console.error("Error fetching HackerOne reports:", e);
        return jsonResponse({ error: "Error fetching data from API" }, 500);
    }
}
