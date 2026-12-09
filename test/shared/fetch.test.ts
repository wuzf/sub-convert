import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchUpstreamText } from '../../src/shared/fetch';

const { fetchWithRetry } = vi.hoisted(() => ({ fetchWithRetry: vi.fn() }));
vi.mock('cloudflare-tools', () => ({ fetchWithRetry }));

describe('fetchUpstreamText', () => {
    beforeEach(() => {
        fetchWithRetry.mockReset();
    });

    it('默认使用 retries=3 并在 2xx 时返回响应文本', async () => {
        const text = vi.fn().mockResolvedValue('ok-body');
        fetchWithRetry.mockResolvedValue({
            ok: true,
            status: 200,
            data: { text }
        });

        const result = await fetchUpstreamText('https://example.com/sub?token=secret');
        expect(result).toBe('ok-body');
        expect(fetchWithRetry).toHaveBeenCalledWith(
            'https://example.com/sub?token=secret',
            expect.objectContaining({ retries: 3, onError: expect.any(Function) })
        );
        expect(text).toHaveBeenCalledTimes(1);
    });

    it('非 2xx 时不读取完整响应体，释放 body 流，且错误消息不泄露 URL 或响应正文', async () => {
        const text = vi.fn().mockResolvedValue('secret-upstream-token-echo');
        const cancel = vi.fn().mockResolvedValue(undefined);
        fetchWithRetry.mockResolvedValue({
            ok: false,
            status: 502,
            data: {
                body: { cancel },
                bodyUsed: false,
                text
            }
        });

        await expect(fetchUpstreamText('https://example.com/sub?token=my-secret')).rejects.toThrow(
            /^Upstream returned HTTP 502$/
        );
        expect(text).not.toHaveBeenCalled();
        expect(cancel).toHaveBeenCalledTimes(1);
    });

    it('重试期间通过 onError 取消被丢弃的中间响应流', async () => {
        const retryCancel = vi.fn().mockResolvedValue(undefined);
        fetchWithRetry.mockImplementation(async (_url: string, opts: { onError?: (err: any, attempt: number) => Promise<void> }) => {
            await opts.onError?.(
                {
                    response: {
                        body: { cancel: retryCancel },
                        bodyUsed: false
                    }
                },
                1
            );
            return {
                ok: true,
                status: 200,
                data: { text: () => Promise.resolve('recovered') }
            };
        });

        await expect(fetchUpstreamText('https://example.com/sub')).resolves.toBe('recovered');
        expect(retryCancel).toHaveBeenCalledTimes(1);
    });
});
