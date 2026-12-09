import { fetchWithRetry } from 'cloudflare-tools';

/**
 * 释放不再消费的 Fetch Response 流，避免在 Cloudflare Workers 重试或非 2xx 失败时挂起连接槽。
 */
async function cancelResponseBody(response: { body?: ReadableStream | null; bodyUsed?: boolean } | undefined): Promise<void> {
    if (!response?.body || response.bodyUsed || typeof response.body.cancel !== 'function') {
        return;
    }
    try {
        await response.body.cancel();
    } catch {
        // 忽略底层流取消异常，避免掩盖主错误
    }
}

/**
 * 拉取上游文本并校验 HTTP 2xx。
 * cloudflare-tools 的 fetchWithRetry 在重试耗尽后对非 2xx 不会抛错，
 * 必须显式检查 response.ok，避免把错误页（如 "error code: 502"）当作有效配置合并。
 */
export async function fetchUpstreamText(url: string, retries = 3): Promise<string> {
    const response = await fetchWithRetry(url, {
        retries,
        onError: async error => {
            if ('response' in error && error.response) {
                await cancelResponseBody(error.response);
            }
        }
    });

    if (!response.ok) {
        await cancelResponseBody(response.data);
        throw new Error(`Upstream returned HTTP ${response.status}`);
    }

    return await response.data.text();
}
